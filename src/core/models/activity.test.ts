import { describe, expect, it } from "vitest";
import {
  canRetry,
  waitedFor,
  createActivity,
  doneLine,
  endedBetween,
  RECENT_KEPT,
  type Activity,
  type Waiting,
} from "./activity";
import type { Demand } from "./scheduler";
import { fakePort } from "../testing/fake-port";
import { createCore } from "../index";
import type { IdeaId, SpaceId } from "../ids";
import type { About, SystemPrompt, TaskId } from "./tasks";
import { TASKS } from "../tasks";

const prompt: SystemPrompt = { instructions: "Be brief.", contract: "Reply with JSON." };
/** A call of `task` starts, with the words its row gives, as models.ts begins one. */
const begin = (activity: Activity, task: TaskId, about?: About, demand: Demand = "asked") =>
  activity.begin(task, TASKS.info(task).activity, about, demand);
const user = [{ role: "user", content: "The learner's own words, never shown in the feed" }] as const;

describe("the model work feed", () => {
  it(
    "follows a call from its start, through the model chosen and its phases, to its end, on the port's " + "clock",
    async () => {
      const port = fakePort();
      await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
      port.models.thinking = [{ phase: "thinking", seconds: 0 }];
      const { models } = createCore(port);
      const seen: string[] = [];
      models.work.activity.subscribe(() => {
        const view = models.work.activity.view();
        const call = view.running[0] ?? view.recent[0];
        seen.push(`${view.running.length}:${call?.phase}:${call?.model?.model ?? "-"}:${call?.outcome?.kind ?? "-"}`);
      });
      const started = port.clock.now();
      const reply = models.asking.ask("idea.lesson", prompt, user, {
        about: { name: "Leader election", space: "s1" as SpaceId, idea: "i1" as IdeaId },
      });
      expect(models.work.activity.view().running).toEqual([]);
      await reply.result;
      const done = models.work.activity.view();
      expect(done.running).toEqual([]);
      expect(done.recent[0]).toMatchObject({
        task: "idea.lesson",
        line: "Writing the lesson for Leader election",
        startedAt: started,
        outcome: { kind: "done" },
        model: { provider: "claude", model: "sonnet", tier: "standard" },
        about: { name: "Leader election", space: "s1", idea: "i1" },
      });
      expect(seen).toEqual(["1:starting:-:-", "1:starting:sonnet:-", "1:thinking:sonnet:-", "0:thinking:sonnet:done"]);
      // Nothing the model was sent, or wrote, is kept.
      expect(JSON.stringify(done)).not.toMatch(/learner's own words|Be brief|ok/);
    },
  );

  it(
    "says a failure with its reason, a stop as a stop, and the tier as the task resolves it (none for " +
      "a model of its own)",
    async () => {
      const port = fakePort();
      await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
      port.models.script = () => new Error("SIGNED_OUT: Claude is not signed in.");
      const { models } = createCore(port);
      await models.asking.ask("bridge.suggest", prompt, user).result.catch(() => undefined);
      expect(models.work.activity.view().recent[0]).toMatchObject({
        line: "Looking for bridges between Spaces",
        outcome: { kind: "failed", code: "SIGNED_OUT", reason: "Claude is not signed in." },
        model: { tier: "standard" },
      });
      port.models.script = () => ["a", "b"];
      const before = models.work.activity.view().recent;
      const notStarted = models.asking.ask("idea.explain", prompt, user);
      notStarted.stop();
      await expect(notStarted.result).rejects.toMatchObject({ code: "STOPPED" });
      expect(models.work.activity.view().recent).toEqual(before);

      port.models.thinking = [{ phase: "thinking", seconds: 0 }];
      const stopped = models.asking.ask("idea.explain", prompt, user, {
        about: { name: "Quorums" },
        onStatus: () => stopped.stop(),
      });
      await expect(stopped.result).rejects.toMatchObject({ code: "STOPPED" });
      expect(models.work.activity.view().recent[0]).toMatchObject({
        line: "Explaining Quorums more simply",
        outcome: { kind: "stopped" },
      });
      await models.settings.setTaskModel("answer.grade", { provider: "codex", model: "gpt" });
      await models.asking.ask("answer.grade", prompt, user, { about: { count: 3 } }).result;
      expect(models.work.activity.view().recent[0]).toMatchObject({
        line: "Grading 3 answers",
        model: { provider: "codex", model: "gpt", tier: null },
      });
    },
  );

  it("with no model chosen, the call fails at once as NO_MODEL and is listed so", async () => {
    const { models } = createCore(fakePort());
    await models.asking.ask("idea.lesson", prompt, user).result.catch(() => undefined);
    expect(models.work.activity.view().recent[0]).toMatchObject({
      model: null,
      outcome: { kind: "failed", code: "NO_MODEL" },
    });
  });

  it("keeps the last RECENT_KEPT finished calls, newest first", () => {
    const activity = createActivity({ now: () => 5 });
    for (let i = 0; i < RECENT_KEPT + 3; i++) begin(activity, "idea.ask", { name: `Idea ${i}` }).end({ kind: "done" });
    const recent = activity.view().recent;
    expect(recent).toHaveLength(RECENT_KEPT);
    expect(recent[0]?.line).toBe(`Answering your question on Idea ${RECENT_KEPT + 2}`);
  });

  it("hears the queue change with no call starting or ending, and keeps the same view until it does", () => {
    const activity = createActivity({ now: () => 0 });
    let waiting: Waiting[] = [];
    const queueListeners = new Set<() => void>();
    activity.watchQueue(
      () => waiting,
      (l) => (queueListeners.add(l), () => queueListeners.delete(l)),
    );
    let heard = 0;
    activity.subscribe(() => heard++);
    const first = activity.view();
    expect(activity.view()).toBe(first);
    const words = TASKS.info("bank.refill").activity;
    waiting = [
      {
        task: "bank.refill",
        words,
        about: { name: "Slow pushing a wave", space: "s1" as SpaceId, idea: "i1" as IdeaId },
        demand: "ahead",
      },
      { task: "bank.refill", words, about: { name: "Vnodes" }, demand: "asked" },
    ];
    // Unheard, the view stands (no tearing): it changes only with the news.
    expect(activity.view()).toBe(first);
    queueListeners.forEach((l) => l());
    expect(heard).toBe(1);
    // Each waiting call in the words it will have once it runs, what it is for, and who asked for it.
    expect(activity.view().queued).toEqual([
      {
        task: "bank.refill",
        line: "Topping up questions for Slow pushing a wave",
        about: { name: "Slow pushing a wave", space: "s1", idea: "i1" },
        demand: "ahead",
      },
      { task: "bank.refill", line: "Topping up questions for Vnodes", about: { name: "Vnodes" }, demand: "asked" },
    ]);
    // News that changed nothing is not passed on (a new list of the same calls included).
    waiting = [...waiting];
    queueListeners.forEach((l) => l());
    expect(heard).toBe(1);
    // Work prepared ahead that the learner asked for is news.
    waiting = [{ ...waiting[0]!, demand: "asked" }, waiting[1]!];
    queueListeners.forEach((l) => l());
    expect(heard).toBe(2);
    // A queue that cannot be read is an empty one.
    activity.watchQueue(
      () => {
        throw new Error("gone");
      },
      () => () => undefined,
    );
    expect(activity.view().queued).toEqual([]);
  });

  it("a listener that throws does not stop the others, nor the call", () => {
    const activity = createActivity({ now: () => 0 });
    let heard = 0;
    activity.subscribe(() => {
      throw new Error("bad listener");
    });
    activity.subscribe(() => heard++);
    expect(() => begin(activity, "idea.ask").end({ kind: "done" })).not.toThrow();
    expect(heard).toBe(2);
  });

  it("says which calls ended between two views in the order they ended, whatever their ids", () => {
    const activity = createActivity({ now: () => 0 });
    const early = begin(activity, "idea.lesson", { name: "Early" });
    const late = begin(activity, "idea.lesson", { name: "Late" });
    const before = activity.view();
    late.end({ kind: "done" });
    early.end({ kind: "failed", code: "TIMEOUT", reason: "Too slow." });
    expect(endedBetween(before, activity.view()).map((c) => c.about.name)).toEqual(["Late", "Early"]);
    expect(endedBetween(activity.view(), activity.view())).toEqual([]);
  });

  it(
    "offers Try again only for a failed call of an idea's lesson work whose idea is known, until a " +
      "later one of it starts",
    () => {
      const activity = createActivity({ now: () => 0 });
      const ids = { space: "s" as SpaceId, idea: "i" as IdeaId };
      begin(activity, "bank.refill", { name: "Quorums", ...ids }).end({
        kind: "failed",
        code: "TIMEOUT",
        reason: "Too slow.",
      });
      begin(activity, "bank.refill", { name: "Quorums" }).end({ kind: "failed", code: "TIMEOUT", reason: "Too slow." });
      begin(activity, "idea.ask", { name: "Quorums", ...ids }).end({
        kind: "failed",
        code: "TIMEOUT",
        reason: "Too slow.",
      });
      begin(activity, "idea.lesson", { name: "Quorums", ...ids }).end({ kind: "stopped" });
      const view = activity.view();
      expect(view.recent.map((c) => canRetry(c, view))).toEqual([false, false, false, true]);
      // Tried again: the refill is under way, and the failed one no longer offers it.
      begin(activity, "bank.refill", { name: "Quorums", ...ids });
      const after = activity.view();
      expect(canRetry(after.recent[3]!, after)).toBe(false);
    },
  );

  it(
    "says of each call whether it was asked for or is prepared ahead, and turns it asked for when the " +
      "learner asks for its work",
    () => {
      const activity = createActivity({ now: () => 0 });
      begin(activity, "idea.explain", { name: "A" });
      const lesson = begin(activity, "idea.lesson", { name: "B", idea: "b" as IdeaId }, "ahead");
      begin(activity, "bank.refill", { name: "C", idea: "c" as IdeaId }, "ahead");
      expect(activity.view().running.map((c) => c.demand === "asked")).toEqual([true, false, false]);
      // The learner waits for what they asked for, and for work on the idea on screen.
      expect(activity.view().running.map((c) => waitedFor(c, "b" as IdeaId))).toEqual([true, true, false]);
      expect(activity.view().running.map((c) => waitedFor(c, undefined))).toEqual([true, false, false]);
      lesson.asked();
      expect(activity.view().running.map((c) => c.demand === "asked")).toEqual([true, true, false]);
    },
  );

  it("has a line for every task, falling back to plain words when the caller gave no name", async () => {
    const doing = (task: TaskId, about: About) => TASKS.info(task).activity.doing(about);
    expect(doing("area.open", { name: "Replication" })).toBe("Drafting the ideas for Replication");
    expect(doing("bank.refill", {})).toBe("Topping up questions for an idea");
    expect(doing("answer.grade", { count: 1 })).toBe("Grading 1 answer");
    for (const task of TASKS.rows) {
      expect(task.activity.doing({}), task.id).not.toBe("");
      expect(task.activity.done, task.id).not.toBe("");
    }
    const port = fakePort();
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    const { models } = createCore(port);
    await models.diagnostics.askTier("standard", "x", user).result;
    expect(models.work.activity.view().recent[0]).toMatchObject({
      task: "diagnostics",
      line: "Trying a model",
      done: "Answered",
    });
    const activity = createActivity({ now: () => 0 });
    begin(activity, "idea.lesson", { name: "Vnodes" }).end({ kind: "done" });
    begin(activity, "answer.grade", { count: 2 }).end({ kind: "done" });
    expect(activity.view().recent.map(doneLine)).toEqual(["Answers graded", "Lesson ready"]);
  });
});

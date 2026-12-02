import { expect, it, vi } from "vitest";
import { fakePort } from "../testing/fake-port";
import type { CompleteRequest, Completion } from "../port";
import type { IdeaKind } from "../types";
import { createModels } from "../models/models";
import { TASKS } from "../tasks";
import { openRecord } from "../record/record";
import { RETRY_FIRST_MS } from "./backoff";
import { createLessons, type LessonReport, type Lessons } from "./lessons";
import { DEFAULT_RULES } from "../learning/rules";
import { createTeaching, LESSON_TASK } from "../teaching";
import { CONTEXTS, bankReply, firstBankReply, lessonReply, refillAnswer, whole } from "../teaching/fixtures";
import { settle } from "../../../tests/support/settle";

/** A report on the lesson as a whole: what answers it is a rewrite, as far as the day's rewrites allow. */
const ON_LESSON: LessonReport = { what: "error", on: "lesson", retired: false, note: null };

let refills = 0;
const refillFor = (request: CompleteRequest): string => refillAnswer(request.messages[0]!.content, ` #${++refills}`);

interface Options {
  /** What a task is answered with; the default is a good lesson, a good bank and a passing check. */
  reply?: (request: CompleteRequest) => string | Error | undefined;
  tiers?: "one" | "two";
  /** Hold every reply until released: lets a test see what is under way. */
  gate?: boolean;
  /** Hold only these tasks' replies until released. */
  hold?: readonly string[];
}

async function world(options: Options = {}) {
  const port = fakePort({}, { now: 1_000_000_000_000 });
  if (options.tiers !== ("none" as unknown)) {
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    if (options.tiers === "two") await port.models.setTier("deep", { provider: "codex", model: "gpt" });
  }
  const calls: { task: string; model: unknown; text: string }[] = [];
  let active = 0;
  const stops: string[] = [];
  let most = 0;
  const waiting: (() => void)[] = [];
  const base = port.models.complete.bind(port.models);
  port.models.script = (request) => {
    const given = options.reply?.(request);
    if (given instanceof Error) return given;
    if (given !== undefined) return [given];
    if (request.task === "idea.lesson") {
      const kind = /Kind: (\w+)/.exec(request.messages[0]!.content)?.[1] ?? "concept";
      const opener = {
        fact: { kind: "hook", text: "A fact to wonder at." },
        procedure: { kind: "worked", text: "Step one." },
        viewpoint: { kind: "take", text: "What is your take?" },
      }[kind];
      return [lessonReply(opener ? { opener } : {})];
    }
    if (request.task === "idea.bank") return [firstBankReply()];
    if (request.task === "bank.refill") return [refillFor(request)];
    if (request.task === "idea.check") return ['{"ok": true}'];
    if (request.task === "bank.whole")
      return [JSON.stringify({ questions: [whole({ prompt: `Whole question ${++refills}: use all three.` })] })];
    return ["{}"];
  };
  port.models.complete = (request, onText, onStatus): Completion => {
    calls.push({ task: request.task, model: request.model, text: request.messages[0]!.content });
    active++;
    most = Math.max(most, active);
    const inner = base(request, onText, onStatus);
    const gate =
      options.gate || options.hold?.includes(request.task)
        ? new Promise<void>((r) => waiting.push(r))
        : Promise.resolve();
    // A held call that is stopped ends at once, as a model's does.
    let stop = () => {};
    const stopping = new Promise<never>((_, reject) => (stop = () => reject(new Error("STOPPED: Stopped."))));
    const result = Promise.race([gate.then(() => inner.result), stopping]).finally(() => active--);
    result.catch(() => undefined);
    return {
      result,
      stop: () => {
        stops.push(request.task);
        inner.stop();
        stop();
      },
    };
  };
  const record = await openRecord(port);
  const models = createModels(port.models, TASKS);
  await models.work.setSettings({ callsAtOnce: 2, prepareAhead: true });
  let changes = 0;
  const make = (): Lessons =>
    createLessons({
      modelWork: models.work,
      teaching: createTeaching(models.asking),
      record: () => record,
      rules: () => DEFAULT_RULES,
      now: () => port.clock.now(),
      changed: async () => void changes++,
    });
  const lessons = make();
  const sid = await record.createSpace({ title: "Photosynthesis", kind: "knowledge", areas: [{ title: "Light" }] });
  const space = record.space(sid);
  await space.outline.set(sid, { contexts: CONTEXTS });
  const area = (await space.state()).areas[0]!.id as never;
  const idea = async (title: string, kind: IdeaKind = "concept", on?: string) => {
    const id = await space.outline.addIdea(area, { title, kind, afterThis: `Do ${title}.` });
    for (const n of [1, 2, 3]) await space.outline.addKeyPoint(id, `${title} key point ${n}`);
    if (on) await space.outline.setBuildsOn(id, (await space.state()).areas[0]!.ideas.find((i) => i.title === on)!.id);
    return id;
  };
  const view = async (id: string) => (await space.state()).areas.flatMap((a) => a.ideas).find((i) => i.id === id)!;
  const tick = settle;
  const releaseOnce = async () => {
    while (waiting.length) waiting.shift()!();
    await settle();
  };
  const release = async () => {
    for (let i = 0; i < 40; i++) {
      while (waiting.length) waiting.shift()!();
      await tick();
    }
  };
  /** Another Space, its ideas made the same way. */
  const other = async (title: string) => {
    const id = await record.createSpace({ title, kind: "knowledge", areas: [{ title: "Only" }] });
    const handle = record.space(id);
    await handle.outline.set(id, { contexts: CONTEXTS });
    const at = (await handle.state()).areas[0]!.id as never;
    const add = async (name: string) => {
      const i = await handle.outline.addIdea(at, { title: name, kind: "concept", afterThis: `Do ${name}.` });
      for (const n of [1, 2, 3]) await handle.outline.addKeyPoint(i, `${name} key point ${n}`);
      return i;
    };
    return { id, handle, add };
  };
  return {
    port,
    record,
    space,
    sid,
    models,
    lessons,
    make,
    idea,
    other,
    view,
    calls,
    stops,
    most: () => most,
    tick,
    release,
    releaseOnce,
    changes: () => changes,
  };
}

const tasks = (calls: { task: string }[]) => calls.map((c) => c.task);

it("a lesson rewritten for a split does not run with Background work off, and is written once it is on", async () => {
  const w = await world();
  const idea = await w.idea("A");
  await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
  w.lessons.show(w.sid);
  w.lessons.focus(idea);
  await w.lessons.regenerate(w.sid, idea);
  expect(tasks(w.calls)).toEqual([]);
  await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: true });
  await w.lessons.settle(w.sid);
  await w.lessons.idle();
  expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(1);
});

it("a report on the lesson does not rewrite it with Background work off", async () => {
  const w = await world();
  const idea = await w.idea("A");
  w.lessons.show(w.sid);
  w.lessons.focus(idea);
  await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
  await w.lessons.ensure(w.sid, idea);
  const before = tasks(w.calls).filter((t) => t === LESSON_TASK).length;
  await w.space.evidence.report({ what: "error", idea });
  expect(w.lessons.answerReport(w.sid, idea, ON_LESSON)).toBe("rewrite");
  await w.lessons.idle();
  expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(before);
});

it("forgetting a Space ends its detached upkeep", async () => {
  const w = await world({ hold: ["bank.refill"] });
  const idea = await w.idea("A");
  await w.lessons.ensure(w.sid, idea);
  await w.lessons.idle();
  // Practice on it about to run out: its upkeep asks for more, detached.
  const point = (await w.view(idea)).keyPoints[0]!;
  for (const q of point.bank.filter((x) => x.type !== "transfer" && x.keyPoints.length === 1)) {
    await w.space.evidence.recordAttempt({
      idea: idea as never,
      keyPoints: [point.id],
      question: q.id,
      prompt: "p",
      form: "typed",
      answer: { text: "x" },
      counts: "practice",
      via: "free",
      grades: [],
    });
  }
  void w.lessons.settle(w.sid);
  await vi.waitFor(() => expect(tasks(w.calls)).toContain("bank.refill"));
  w.lessons.forgetSpace(w.sid);
  await w.record.archiveSpace(w.sid);
  await w.tick();
  try {
    expect(w.stops).toContain("bank.refill");
  } finally {
    await w.release();
    await w.lessons.idle();
  }
});

it(
  "a withdrawn question stays owed a replacement when " + "the refill fails, and is asked for again after a pause",
  async () => {
    let failed = false;
    const w = await world({
      reply: (r) =>
        r.task === "bank.refill" && failed
          ? new Error("TIMEOUT: transient")
          : r.task === "idea.bank"
            ? bankReply()
            : undefined,
    });
    const idea = await w.idea("A");
    await w.space.outline.set(idea, { opened: true });
    await w.lessons.ensure(w.sid, idea);
    await w.lessons.idle();
    const gone = (await w.view(idea)).keyPoints[0]!.bank.find(
      (q) => q.type !== "transfer" && q.keyPoints.length === 1,
    )!;
    await w.space.evidence.report({ what: "error", idea, question: gone.id, note: "two answers are right" });
    await w.space.teaching.retireQuestion(gone.id, "reported");
    failed = true;
    expect(
      w.lessons.answerReport(w.sid, idea, {
        what: "error",
        on: "question",
        question: gone,
        retired: true,
        note: "two answers are right",
      }),
    ).toBe("replace");
    await w.lessons.idle();
    const marker = `A question on P1 was reported as wrong and withdrawn: ${JSON.stringify(gone.prompt)}`;
    expect(w.calls.some((r) => r.text.includes(marker))).toBe(true);
    const before = w.calls.length;
    w.port.time.now += RETRY_FIRST_MS;
    failed = false;
    await w.lessons.settle(w.sid);
    await w.lessons.idle();
    expect(w.calls.slice(before).map((r) => r.text)).toEqual(expect.arrayContaining([expect.stringContaining(marker)]));
  },
);

it("preparing ahead leaves out an idea cooling down after a failure: the one after it takes its place", async () => {
  let refuseA = true;
  const w = await world({
    reply: (r) =>
      r.task === LESSON_TASK && refuseA && r.messages[0]!.content.includes('Idea: "A"')
        ? new Error("TIMEOUT: A timed out")
        : undefined,
  });
  const a = await w.idea("A");
  const b = await w.idea("B");
  const c = await w.idea("C");
  await w.lessons.ensure(w.sid, a);
  expect(w.lessons.lessonState(a)?.phase).toBe("failed");
  refuseA = false;
  w.lessons.show(w.sid);
  w.lessons.focus(null);
  await w.lessons.prepare(w.sid);
  await w.lessons.idle();
  expect((await w.view(b)).lesson).not.toBeNull();
  // Only the next one: an idea further on waits until the learner is nearer.
  expect((await w.view(c)).lesson).toBeNull();
});

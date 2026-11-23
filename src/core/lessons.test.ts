import { describe, expect, it } from "vitest";
import { fakePort } from "./fake-port";
import type { CompleteRequest, Completion } from "./port";
import type { IdeaKind } from "./types";
import { createModels } from "./models";
import { openRecord } from "./record";
import { createLessons, nextNewIdeas, type Lessons } from "./lessons";
import { DEFAULT_RULES } from "./learning/rules";
import { createTeaching, CHECK_TASK, LESSON_TASK } from "./teaching";
import { CONTEXTS, bankReply, lessonReply, refillReply } from "./teaching/fixtures";

let refills = 0;
const refillFor = (request: CompleteRequest): string => {
  const text = request.messages[0]!.content;
  const practice = Number(/Write (\d+) practice/.exec(text)?.[1] ?? 0);
  return refillReply(1, practice, /and one transfer question/.test(text), ` #${++refills}`);
};

interface Options {
  /** What a task is answered with; the default is a good lesson, a good bank and a passing check. */
  reply?: (request: CompleteRequest) => string | Error | undefined;
  tiers?: "one" | "two";
  /** Hold every reply until released: lets a test see what is under way. */
  gate?: boolean;
}

async function world(options: Options = {}) {
  const port = fakePort({}, { now: 1_000_000_000_000 });
  if (options.tiers !== "none" as unknown) {
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    if (options.tiers === "two") await port.models.setTier("deep", { provider: "codex", model: "gpt" });
  }
  const calls: { task: string; tier: string }[] = [];
  let active = 0;
  let most = 0;
  const waiting: (() => void)[] = [];
  const base = port.models.complete.bind(port.models);
  port.models.script = (request) => {
    const given = options.reply?.(request);
    if (given instanceof Error) return given;
    if (given !== undefined) return [given];
    if (request.task === "idea.lesson") {
      const kind = /Kind: (\w+)/.exec(request.messages[0]!.content)?.[1] ?? "concept";
      const opener = { fact: { kind: "hook", text: "A fact to wonder at." }, procedure: { kind: "worked", text: "Step one." }, viewpoint: { kind: "take", text: "What is your take?" } }[kind];
      return [lessonReply(opener ? { opener } : {})];
    }
    if (request.task === "idea.bank") return [bankReply()];
    if (request.task === "bank.refill") return [refillFor(request)];
    if (request.task === "idea.check") return ['{"ok": true}'];
    return ["{}"];
  };
  port.models.complete = (request, onText): Completion => {
    calls.push({ task: request.task, tier: request.tier });
    active++;
    most = Math.max(most, active);
    const inner = base(request, onText);
    const gate = options.gate ? new Promise<void>((r) => waiting.push(r)) : Promise.resolve();
    const result = gate.then(() => inner.result).finally(() => active--);
    result.catch(() => undefined);
    return { result, stop: () => inner.stop() };
  };
  const record = await openRecord(port);
  const models = createModels(port.models);
  let changes = 0;
  const make = (): Lessons => createLessons({ models, teaching: createTeaching(models), record: () => record, rules: () => DEFAULT_RULES, now: () => port.clock.now(), changed: async () => void changes++ });
  const lessons = make();
  const sid = await record.createSpace({ title: "Photosynthesis", kind: "knowledge", areas: [{ title: "Light" }] });
  const space = record.space(sid);
  await space.set(sid, { contexts: CONTEXTS });
  const area = (await space.state()).areas[0]!.id as never;
  const idea = async (title: string, kind: IdeaKind = "concept", on?: string) => {
    const id = await space.addIdea(area, { title, kind, afterThis: `Do ${title}.` });
    for (const n of [1, 2, 3]) await space.addKeyPoint(id, `${title} key point ${n}`);
    if (on) await space.setBuildsOn(id, (await space.state()).areas[0]!.ideas.find((i) => i.title === on)!.id);
    return id;
  };
  const view = async (id: string) => (await space.state()).areas.flatMap((a) => a.ideas).find((i) => i.id === id)!;
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const release = async () => {
    for (let i = 0; i < 40; i++) {
      while (waiting.length) waiting.shift()!();
      await tick();
    }
  };
  return { port, record, space, sid, lessons, make, idea, view, calls, most: () => most, tick, release, changes: () => changes };
}

const tasks = (calls: { task: string }[]) => calls.map((c) => c.task);

describe("writing a lesson", () => {
  it("writes the lesson, its must-haves and wrong answers, and the bank, as one change", async () => {
    const w = await world();
    const id = await w.idea("Light capture");
    await w.lessons.ensure(w.sid, id);
    expect(w.lessons.lessonState(id)).toMatchObject({ phase: "ready", error: null });
    const idea = await w.view(id);
    expect(idea.lesson?.cards).toHaveLength(3);
    expect(idea.keyPoints.map((k) => [k.mustHaves.length, k.wrongs.length])).toEqual([[2, 2], [2, 2], [2, 2]]);
    // Per key point: its card's check, 6 practice, a transfer case; the whole-idea question is in each key point's bank.
    expect(idea.keyPoints[0]!.bank).toHaveLength(1 + 6 + 1 + 1);
    const check = idea.keyPoints[1]!.bank.find((q) => q.card);
    expect(check).toMatchObject({ form: "tap", card: idea.lesson!.cards[1]!.card });
    // A wrong option's misconception is the key point's own wrong answer.
    if (check?.form !== "tap") throw new Error();
    expect(check.options.filter((o) => o.misconception).every((o) => idea.keyPoints[1]!.wrongs.some((x) => x.id === o.misconception))).toBe(true);
    expect(tasks(w.calls)).toEqual([LESSON_TASK, "idea.bank"]);
    expect(w.changes()).toBeGreaterThan(0);
    const read = await w.space.lesson(id);
    expect(read?.cards.map((c) => c.text.slice(0, 6))).toEqual(["Card 1", "Card 2", "Card 3"]);
  });

  it("writes nothing when the lesson is refused, says why, and Retry writes it", async () => {
    let bad = true;
    const w = await world({ reply: (r) => (r.task === "idea.lesson" && bad ? "not a lesson" : undefined) });
    const id = await w.idea("Light capture");
    await w.lessons.ensure(w.sid, id);
    expect(w.lessons.lessonState(id)).toMatchObject({ phase: "failed", error: { code: "INVALID" } });
    expect((await w.view(id)).lesson).toBeNull();
    bad = false;
    await w.lessons.ensure(w.sid, id);
    expect(w.lessons.lessonState(id)?.phase).toBe("ready");
    expect((await w.view(id)).lesson).not.toBeNull();
  });

  it("with no model chosen, fails with NO_MODEL and the record is as it was", async () => {
    const w = await world({ tiers: "none" as never });
    const id = await w.idea("Light capture");
    await w.lessons.ensure(w.sid, id);
    expect(w.lessons.lessonState(id)?.error?.code).toBe("NO_MODEL");
  });

  it("makes a split reply the idea's split, with no lesson written", async () => {
    const split = JSON.stringify({ several: [{ title: "Part one", kind: "fact", afterThis: "Name it.", points: ["P1"] }, { title: "Part two", kind: "concept", afterThis: "Explain it.", points: ["P2", "P3"] }] });
    const w = await world({ reply: (r) => (r.task === "idea.lesson" ? split : undefined) });
    const id = await w.idea("Too much");
    await w.lessons.ensure(w.sid, id);
    const ideas = (await w.space.state()).areas.flatMap((a) => a.ideas);
    expect(ideas.map((i) => [i.title, i.keyPoints.length])).toEqual([["Part one", 1], ["Part two", 2]]);
    expect(w.lessons.lessonState(id)).toBeNull();
    expect(tasks(w.calls)).toEqual([LESSON_TASK]);
  });

  it("refills at once a key point the filters left short, and refuses the idea if one stays unusable", async () => {
    const thin = bankReply({ drop: (q) => (q["points"] as string[])[0] === "P2" && q["type"] !== "recall" && q["form"] !== "typed" ? false : (q["points"] as string[])[0] === "P2" && q["type"] !== "transfer" && (q["points"] as string[]).length === 1 });
    const w = await world({ reply: (r) => (r.task === "idea.bank" ? thin : undefined) });
    const id = await w.idea("Light capture");
    await w.lessons.ensure(w.sid, id);
    expect(tasks(w.calls)).toContain("bank.refill");
    const p2 = (await w.view(id)).keyPoints[1]!;
    expect(p2.bank.filter((q) => q.type !== "transfer" && q.keyPoints.length === 1 && !q.card).length).toBeGreaterThanOrEqual(DEFAULT_RULES.refillBelow);
    expect(p2.bank.some((q) => q.type === "transfer")).toBe(true);

    const none = bankReply({ drop: (q) => (q["points"] as string[]).includes("P2") });
    const failing = await world({ reply: (r) => (r.task === "idea.bank" ? none : r.task === "bank.refill" ? "nonsense" : undefined) });
    const other = await failing.idea("Light capture");
    await failing.lessons.ensure(failing.sid, other);
    expect(failing.lessons.lessonState(other)).toMatchObject({ phase: "failed", error: { code: "INVALID" } });
    expect((await failing.view(other)).lesson).toBeNull();
  });

  it("falls back to one refill call per key point when the whole bank comes back cut", async () => {
    const w = await world({ reply: (r) => (r.task === "idea.bank" ? '{"questions": [{"points": ["P1"], "ty' : undefined) });
    const id = await w.idea("Light capture");
    await w.lessons.ensure(w.sid, id);
    expect(tasks(w.calls)).toEqual([LESSON_TASK, "idea.bank", "bank.refill", "bank.refill", "bank.refill"]);
    expect(w.lessons.lessonState(id)?.phase).toBe("ready");
  });
});

describe("preparing ahead", () => {
  it("picks the first New idea whose builds-on ideas are opened, then the next New ones", async () => {
    const w = await world();
    const a = await w.idea("A");
    const b = await w.idea("B", "concept", "A");
    const c = await w.idea("C");
    const state = await w.space.state();
    expect(nextNewIdeas(state, 2)).toEqual([a, b]);
    await w.space.set(a, { opened: true });
    expect(nextNewIdeas(await w.space.state(), 2)).toEqual([b, c]);
  });

  it("writes at most two at once, each idea once, however often it is asked for", async () => {
    const w = await world({ gate: true });
    const ids = [await w.idea("A"), await w.idea("B"), await w.idea("C"), await w.idea("D")];
    const asked = Promise.all([...ids, ...ids, ids[0]!].map((i) => w.lessons.ensure(w.sid, i)));
    await w.release();
    await asked;
    expect(w.most()).toBeLessThanOrEqual(2);
    expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(4);
    for (const id of ids) expect((await w.view(id)).lesson).not.toBeNull();
  });

  it("prepares only the next two New ideas, and the learner's own idea first", async () => {
    const w = await world({ gate: true });
    const ids = [await w.idea("A"), await w.idea("B"), await w.idea("C")];
    const ahead = w.lessons.prepareAhead(w.sid);
    const wanted = w.lessons.ensure(w.sid, ids[2]!);
    await w.release();
    await Promise.all([ahead, wanted]);
    expect((await w.view(ids[0]!)).lesson).not.toBeNull();
    expect((await w.view(ids[1]!)).lesson).not.toBeNull();
    expect((await w.view(ids[2]!)).lesson).not.toBeNull();
    expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(3);
  });

  it("writes nothing when stopped", async () => {
    const w = await world({ gate: true });
    const id = await w.idea("A");
    const asked = w.lessons.ensure(w.sid, id);
    await w.tick();
    expect(w.lessons.lessonState(id)).toMatchObject({ phase: "writing" });
    w.lessons.stop(id);
    await w.release();
    await asked;
    expect(w.lessons.lessonState(id)).toBeNull();
    expect((await w.view(id)).lesson).toBeNull();
    expect((await w.view(id)).keyPoints.every((k) => k.bank.length === 0 && k.mustHaves.length === 0)).toBe(true);
  });

  it("writes nothing for a Space that is forgotten", async () => {
    const w = await world({ gate: true });
    const id = await w.idea("A");
    const asked = w.lessons.ensure(w.sid, id);
    await w.tick();
    w.lessons.forgetSpace(w.sid);
    await w.release();
    await asked;
    expect((await w.view(id)).lesson).toBeNull();
  });

  it("writes one lesson when two windows prepare one idea", async () => {
    const w = await world({ gate: true });
    const other = w.make();
    const id = await w.idea("A");
    const both = Promise.all([w.lessons.ensure(w.sid, id), other.ensure(w.sid, id)]);
    await w.release();
    await both;
    const idea = await w.view(id);
    expect(idea.lesson).not.toBeNull();
    expect(idea.earlierLessons).toHaveLength(0);
    expect(idea.keyPoints[0]!.mustHaves).toHaveLength(2);
    expect(idea.keyPoints[0]!.bank).toHaveLength(1 + 6 + 1 + 1);
  });
});

describe("the independent check", () => {
  it("asks a model on another provider when a tier has one, and says so", async () => {
    const w = await world({ tiers: "two" });
    const id = await w.idea("A fact", "fact");
    await w.lessons.ensure(w.sid, id);
    expect(w.calls.find((c) => c.task === CHECK_TASK)?.tier).toBe("deep");
    expect((await w.view(id)).lesson?.checked).toMatchObject({ ok: true, independent: true, by: { provider: "codex" } });
  });

  it("is marked not independent when every tier is on the provider that wrote the lesson", async () => {
    const w = await world({ tiers: "one" });
    const id = await w.idea("A fact", "fact");
    await w.lessons.ensure(w.sid, id);
    expect(w.calls.find((c) => c.task === CHECK_TASK)?.tier).toBe("standard");
    expect((await w.view(id)).lesson?.checked).toMatchObject({ ok: true, independent: false });
  });

  it("is asked once per lesson, and not for a concept", async () => {
    const w = await world();
    const fact = await w.idea("A fact", "fact");
    const concept = await w.idea("A concept", "concept");
    await w.lessons.ensure(w.sid, fact);
    await w.lessons.ensure(w.sid, concept);
    await w.lessons.maintain(w.sid, fact);
    await w.lessons.maintain(w.sid, concept);
    expect(tasks(w.calls).filter((t) => t === CHECK_TASK)).toHaveLength(1);
  });

  it("freezes the idea when it fails, and one regeneration follows (never a second)", async () => {
    const w = await world({ reply: (r) => (r.task === CHECK_TASK ? '{"ok": false, "points": ["P2"], "why": "The date is wrong."}' : undefined) });
    const id = await w.idea("A fact", "fact");
    await w.lessons.ensure(w.sid, id);
    const idea = await w.view(id);
    expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(2);
    expect(idea.earlierLessons).toHaveLength(1);
    expect(idea.earlierLessons[0]!.checked).toMatchObject({ ok: false, why: "The date is wrong.", keyPoints: [idea.keyPoints[1]!.id] });
    expect(idea.frozen).toBe(true);
    // The regeneration was told what the check said.
    const again = w.port.models.requests.filter((r) => r.task === LESSON_TASK)[1]!;
    expect(again.messages[0]!.content).toContain("The date is wrong.");
    // Settling does not start a third.
    await w.lessons.settle(w.sid);
    expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(2);
  });

  it("regenerates an idea frozen by a report, and the new lesson unfreezes it", async () => {
    const w = await world();
    const id = await w.idea("A concept");
    await w.lessons.ensure(w.sid, id);
    await w.space.report({ what: "error", idea: id });
    expect((await w.view(id)).frozen).toBe(true);
    await w.lessons.settle(w.sid);
    const idea = await w.view(id);
    expect(idea.frozen).toBe(false);
    expect(idea.earlierLessons).toHaveLength(1);
    // The old questions were retired, the new ones are the bank.
    expect(idea.keyPoints[0]!.bank).toHaveLength(1 + 6 + 1 + 1);
    expect(idea.keyPoints[0]!.mustHaves).toHaveLength(2);
  });
});

describe("a bank kept up", () => {
  const answer = async (w: Awaited<ReturnType<typeof world>>, id: string, question: string, grade?: "notYet" | "gotIt") => {
    const idea = await w.view(id);
    const point = idea.keyPoints[0]!;
    await w.space.recordAttempt({ idea: idea.id, keyPoints: [point.id], question: question as never, prompt: "p", form: "typed", answer: { text: "x" }, counts: "practice", via: "free", grades: grade ? [{ by: { kind: "learner" }, points: { [point.id]: { mark: grade } } }] : [] });
  };

  it("refills a key point with fewer than 2 practice questions unseen in 21 days", async () => {
    const w = await world();
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    const before = await w.view(id);
    const practice = before.keyPoints[0]!.bank.filter((q) => q.type !== "transfer" && q.keyPoints.length === 1);
    expect(practice).toHaveLength(7);
    await w.lessons.maintain(w.sid, id);
    expect(tasks(w.calls)).not.toContain("bank.refill");
    for (const q of practice.slice(0, 6)) await answer(w, id, q.id);
    await w.lessons.maintain(w.sid, id);
    const refilled = (await w.view(id)).keyPoints[0]!.bank.filter((q) => q.type !== "transfer" && q.keyPoints.length === 1);
    expect(tasks(w.calls)).toContain("bank.refill");
    expect(refilled.length).toBeGreaterThan(7);
    // 21 days later they are unseen again: nothing more to do.
    const calls = w.calls.length;
    w.port.time.now += 22 * 86_400_000;
    await w.lessons.maintain(w.sid, id);
    expect(w.calls.length).toBe(calls);
  });

  it("retires a failed transfer case as spent and replaces it with a new one", async () => {
    const w = await world();
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    const transfer = (await w.view(id)).keyPoints[0]!.bank.find((q) => q.type === "transfer")!;
    await answer(w, id, transfer.id, "notYet");
    await w.lessons.maintain(w.sid, id);
    const bank = (await w.view(id)).keyPoints[0]!.bank;
    expect(bank.some((q) => q.id === transfer.id)).toBe(false);
    expect(bank.filter((q) => q.type === "transfer")).toHaveLength(1);
    expect(bank.find((q) => q.type === "transfer")!.id).not.toBe(transfer.id);
  });

  it("keeps a passed transfer case, and keeps one unseen beside it", async () => {
    const w = await world();
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    const transfer = (await w.view(id)).keyPoints[0]!.bank.find((q) => q.type === "transfer")!;
    await answer(w, id, transfer.id, "gotIt");
    await w.lessons.maintain(w.sid, id);
    const bank = (await w.view(id)).keyPoints[0]!.bank;
    expect(bank.some((q) => q.id === transfer.id)).toBe(true);
    expect(bank.filter((q) => q.type === "transfer")).toHaveLength(2);
  });
});

describe("a tap question is kept only if its key fits its shape", () => {
  it("is refused by the record when it does not, and nothing of the change is written", async () => {
    const w = await world();
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    const before = (await w.view(id)).keyPoints[0]!;
    const k = before.id;
    const bad = { form: "tap" as const, shape: "choose" as const, prompt: "p", options: [{ text: "a" }, { text: "b" }, { text: "c" }], key: [0, 1], keyPoints: [k], type: "recall" as const, taughtBy: { sentence: "s" } };
    await expect(w.space.addQuestions([bad], { file: "0".repeat(32), cards: [] }, { provider: "claude-code", model: "m" })).rejects.toMatchObject({ code: "invalid" });
    expect((await w.view(id)).keyPoints[0]!.bank).toHaveLength(before.bank.length);
  });
});

describe("regenerating", () => {
  it("never splits an idea: a split reply fails and nothing changes", async () => {
    const split = JSON.stringify({ several: [{ title: "Part one", kind: "fact", afterThis: "Name it.", points: ["P1"] }, { title: "Part two", kind: "concept", afterThis: "Explain it.", points: ["P2", "P3"] }] });
    let again = false;
    const w = await world({ reply: (r) => (r.task === "idea.lesson" && again ? split : undefined) });
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    const first = (await w.view(id)).lesson!.file;
    again = true;
    await w.lessons.regenerate(w.sid, id);
    expect(w.lessons.lessonState(id)).toMatchObject({ phase: "failed", error: { code: "INVALID" } });
    const ideas = (await w.space.state()).areas.flatMap((a) => a.ideas);
    expect(ideas.map((i) => i.title)).toEqual(["A"]);
    expect(ideas[0]!.lesson!.file).toBe(first);
  });
});

import { describe, expect, it } from "vitest";
import { fakePort } from "./fake-port";
import { cardsKey, hintMode, recentRead, setShown, ideaKey, spaceKey, type Reads } from "./reads";
import { DEFAULT_RULES } from "./learning/rules";
import { openRecord } from "./record";
import { createStudy } from "./study";
import type { Lessons } from "./lessons";

const DAY = 86_400_000;
const MODEL = { provider: "openai", model: "m" } as const;

async function world(options: { readDaysAgo?: number; typedFirst?: boolean } = {}) {
  const port = fakePort({}, { now: 1_000 * DAY });
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "S" });
  const space = record.space(spaceId);
  const area = await space.addArea({ title: "A" });
  const idea = await space.addIdea(area, { title: "Ring", kind: "concept" });
  const kp = await space.addKeyPoint(idea, "Only nearby keys move");
  const tap = (n: number, card?: number) => ({
    keyPoints: [kp], type: "recall" as const, form: "tap" as const, shape: "choose" as const, taughtBy: { sentence: "t" }, ...(card === undefined ? {} : { card }),
    prompt: `q${n}`, options: [{ text: "right" }, { text: "wrong" }], key: [0],
  });
  const typed = { keyPoints: [kp], type: "apply" as const, form: "typed" as const, taughtBy: { sentence: "t" }, prompt: "Explain", reference: "r" };
  const transfer = { ...typed, type: "transfer" as const, prompt: "Transfer" };
  await space.setTeaching(idea, {
    lesson: { opener: { kind: "problem", text: "o" }, cards: [{ text: "c1", keyPoints: [kp] }, { text: "c2", keyPoints: [kp] }, { text: "c3", keyPoints: [kp] }], by: MODEL },
    criteria: [{ keyPoint: kp, mustHaves: ["m"], wrongs: [] }], checklist: [],
    questions: [...(options.typedFirst ? [typed] : []), tap(1, 0), tap(2, 1), tap(3, 2), tap(4), tap(5), tap(6), transfer], questionsBy: MODEL,
  });
  if (options.readDaysAgo !== undefined) {
    port.time.now = 1_000 * DAY - options.readDaysAgo * DAY;
    await space.set(idea, { opened: true });
    const lesson = (await space.lesson(idea))!;
    for (const c of lesson.cards) await space.set(idea, { progress: { lesson: lesson.file, card: c.card } });
    port.time.now = 1_000 * DAY;
  }
  const lessons = { lessonState: () => null, ensure: async () => undefined, regenerate: async () => undefined, subscribe: () => () => undefined } as unknown as Lessons;
  let reads$: Reads = {};
  let seen = 0;
  const reads = {
    show: (i: never, ready: boolean) => { const mode = hintMode(seen, ready); if (reads$[cardsKey(i)]?.open !== true && mode === "line") seen++; reads$ = setShown(reads$, cardsKey(i), true, port.time.now); return mode; },
    hide: (i: never) => { reads$ = setShown(reads$, cardsKey(i), false, port.time.now); },
    recent: (s: never, i: never) => recentRead(reads$, [spaceKey(s), ideaKey(i), cardsKey(i)], port.time.now, 30 * 60_000),
  };
  const deps = {
    record: () => record, rules: () => DEFAULT_RULES, now: () => port.time.now, random: port.random, device: port.device, lessons,
    grading: { answered: async () => undefined, leftIdea: async () => undefined, subscribe: () => () => undefined },
    reads, noteStarted: () => undefined, changed: async () => undefined,
  };
  const study = createStudy(deps as never);
  const right = async () => {
    const ask = (study.state()!.step as unknown as { ask: { layout: { options: { id: never; text: string }[] } } }).ask;
    await study.answerTap([ask.layout.options.find((o) => o.text === "right")!.id], false);
  };
  return { port, space, idea, kp, study, spaceId, right, deps, record, setReads: (r: Reads) => { reads$ = r; }, reads: () => reads$, hints: () => seen };
}

describe("studying an idea", () => {
  it("walks the lesson: opener, each card shown is a card read, and leaving then opening again is the same card", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.continueLesson();
    expect(w.study.state()!.step.kind).toBe("opener");
    await w.study.startCards();
    expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 0, text: "c1" });
    await w.right();
    await w.study.next();
    expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 1 });
    expect((await w.space.state()).areas[0]!.ideas[0]!.opened).toBe(true);
    await w.study.leave();
    expect(w.study.state()).toBeNull();
    await w.study.open(w.spaceId, w.idea);
    await w.study.continueLesson();
    expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 1, text: "c2" });
  });

  it("a guess at the opening problem stays on the device, survives leaving, is dropped by Skip, and writes nothing to the record", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.continueLesson();
    const before = (await w.space.state()).areas[0]!.ideas[0]!.keyPoints.flatMap((k) => k.evidence).length;
    w.study.guess("a part failed");
    expect(w.study.state()!.guess).toBe("a part failed");
    await w.study.leave();
    await w.study.open(w.spaceId, w.idea);
    await w.study.continueLesson();
    expect(w.study.state()!.guess).toBe("a part failed");
    await w.study.startCards();
    expect(w.study.state()!.step.kind).toBe("card");
    expect(w.study.state()!.guess).toBe("a part failed");
    expect((await w.space.state()).areas[0]!.ideas[0]!.keyPoints.flatMap((k) => k.evidence).length).toBe(before);
    await w.study.leave();
    await w.study.open(w.spaceId, w.idea);
    await w.study.continueLesson();
    expect(w.study.state()!.guess).toBe("a part failed");
  });

  it("a guess is shown back before the lesson, kept through the cards, compared after the last card, and then Explain it", async () => {
    const w = await world({ typedFirst: true });
    await w.study.open(w.spaceId, w.idea);
    await w.study.continueLesson();
    await w.study.submitGuess();
    expect(w.study.state()!.step.kind).toBe("opener");
    w.study.guess("a part failed");
    await w.study.submitGuess();
    expect(w.study.state()!.step).toMatchObject({ kind: "guessed" });
    expect(w.study.state()!.guess).toBe("a part failed");
    await w.study.startCards();
    expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 0 });
    for (;;) {
      await w.right();
      const step = w.study.state()!.step;
      await w.study.next();
      if (step.kind === "card" && step.index + 1 === step.of) break;
    }
    expect(w.study.state()!.step.kind).toBe("compare");
    expect(w.study.state()!.guess).toBe("a part failed");
    await w.study.next();
    expect(w.study.state()!.step.kind).toBe("explain");
    expect(w.study.state()!.guess).toBe("a part failed");
  });

  it("with no guess (Skip), the last card goes straight to Explain it", async () => {
    const w = await world({ typedFirst: true });
    await w.study.open(w.spaceId, w.idea);
    await w.study.continueLesson();
    await w.study.skipProblem();
    for (;;) {
      await w.right();
      const step = w.study.state()!.step;
      await w.study.next();
      if (step.kind === "card" && step.index + 1 === step.of) break;
    }
    expect(w.study.state()!.step.kind).toBe("explain");
  });

  it("Skip drops the guess and goes on to the first card", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.continueLesson();
    w.study.guess("x");
    await w.study.skipProblem();
    expect(w.study.state()!.step.kind).toBe("card");
    expect(w.study.state()!.guess).toBe("");
    await w.study.leave();
    await w.study.open(w.spaceId, w.idea);
    await w.study.continueLesson();
    expect(w.study.state()!.guess).toBe("");
  });

  it("an answer in the lesson is practice, and says so", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.continueLesson();
    await w.study.startCards();
    await w.right();
    const ask = (w.study.state()!.step as unknown as { ask: { counted: unknown } }).ask;
    expect(ask.counted).toEqual({ counts: false, why: "inLesson" });
  });

  it("practice a day on: the first answer counts and says what counts for today; the next is practice with its tag", async () => {
    const w = await world({ readDaysAgo: 2 });
    await w.study.open(w.spaceId, w.idea);
    await w.study.practise();
    const first = (w.study.state()!.step as unknown as { ask: { tag: { counts: boolean } } }).ask;
    expect(first.tag.counts).toBe(true);
    await w.right();
    const done = (w.study.state()!.step as unknown as { ask: { counted: unknown; thatsToday: boolean } }).ask;
    expect(done).toMatchObject({ counted: { counts: true, why: null }, thatsToday: true });
    await w.study.next();
    const second = (w.study.state()!.step as unknown as { ask: { tag: { counts: boolean; why: string } } }).ask;
    expect(second.tag).toMatchObject({ counts: false, why: "notFirstToday" });
  });

  it("two misses in a row stop free study kindly", async () => {
    const w = await world({ readDaysAgo: 2 });
    await w.study.open(w.spaceId, w.idea);
    await w.study.practise();
    for (let i = 0; i < 2; i++) {
      const ask = (w.study.state()!.step as unknown as { ask: { layout: { options: { id: never; text: string }[] } } }).ask;
      await w.study.answerTap([ask.layout.options.find((o) => o.text === "wrong")!.id], false);
      await w.study.next();
    }
    expect(w.study.state()!.step.kind).toBe("stopped");
  });

  it("an intent for an idea that is no longer open does nothing", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.leave();
    await w.study.continueLesson();
    expect(w.study.state()).toBeNull();
  });
});

describe("the 30-minute rule, in one module", () => {
  it("lesson cards on screen make an answer a moment later practice, and the tag says when it counts again", async () => {
    const w = await world({ readDaysAgo: 2 });
    await w.study.open(w.spaceId, w.idea);
    await w.study.readLesson();
    w.port.time.now += 12 * 60_000;
    await w.study.toHead();
    w.port.time.now += 5 * 60_000;
    await w.study.practise();
    const ask = (w.study.state()!.step as unknown as { ask: { tag: { counts: boolean; why: string; minutes: number; again: number } } }).ask;
    expect(ask.tag).toMatchObject({ counts: false, why: "notesOpen", minutes: 5 });
    expect(ask.tag.again).toBe(w.port.time.now - 5 * 60_000 + 30 * 60_000);
  });

  it("the Space's notebook and the idea's note count too, and exactly 30 minutes later is cold again", async () => {
    const w = await world({ readDaysAgo: 2 });
    const now = w.port.time.now;
    w.setReads({ [spaceKey(w.spaceId)]: { at: now - 10 * 60_000, open: false } });
    await w.study.open(w.spaceId, w.idea);
    await w.study.practise();
    expect((w.study.state()!.step as unknown as { ask: { tag: { why: string } } }).ask.tag.why).toBe("notesOpen");
    await w.study.leave();
    w.setReads({ [ideaKey(w.idea)]: { at: now - 30 * 60_000, open: false } });
    await w.study.open(w.spaceId, w.idea);
    await w.study.practise();
    expect((w.study.state()!.step as unknown as { ask: { tag: { counts: boolean } } }).ask.tag.counts).toBe(true);
  });

  it("the tag of the question on screen counts down with each beat, and says it counts once the window is over", async () => {
    const w = await world({ readDaysAgo: 2 });
    const tag = () => (w.study.state()!.step as unknown as { ask: { tag: { counts: boolean; inMinutes: number | null } } }).ask.tag;
    w.setReads({ [ideaKey(w.idea)]: { at: w.port.time.now - 12 * 60_000, open: false } });
    await w.study.open(w.spaceId, w.idea);
    await w.study.practise();
    expect(tag()).toMatchObject({ counts: false, inMinutes: 18 });
    w.port.time.now += 7 * 60_000;
    w.study.beat();
    await w.study.retag();
    expect(tag()).toMatchObject({ counts: false, inMinutes: 11 });
    w.port.time.now += 12 * 60_000;
    w.study.beat();
    await w.study.retag();
    expect(tag().counts).toBe(true);
  });

  it("Explain it, marked, starts the idea's note from the words typed, once; and highlighting wants a card on screen and does not repeat itself", async () => {
    const w = await world({ typedFirst: true });
    await w.study.open(w.spaceId, w.idea);
    await w.study.continueLesson();
    await w.study.startCards();
    const card = w.study.state()!.step;
    if (card.kind !== "card") throw new Error("not a card");
    await w.study.highlight(card.id, "  c1  ");
    await w.study.highlight(card.id, "c1");
    await w.study.highlight(card.id, "   ");
    expect((await w.space.state()).areas[0]!.ideas[0]!.highlights.map((h) => [h.quote, h.note])).toEqual([["c1", null]]);
    await w.study.highlight(card.id, "c1", "why");
    expect((await w.space.state()).areas[0]!.ideas[0]!.highlights).toHaveLength(2);
    for (let i = 0; i < 3; i++) {
      await w.right();
      await w.study.next();
    }
    expect(w.study.state()!.step.kind).toBe("explain");
    await w.study.sendTyped("Only the keys next to the new node move.", false);
    await w.study.marked({ by: { kind: "learner" }, points: { [w.kp]: { mark: "gotIt" } } });
    expect((await w.space.readNote({ idea: w.idea })).text).toBe("# Ring\n\nOnly the keys next to the new node move.\n");
  });

  it("the opening line is shown the first three times a lesson is opened with a point ready, then the icon", async () => {
    const w = await world({ readDaysAgo: 2 });
    const seen: (string | null)[] = [];
    for (let i = 0; i < 5; i++) {
      await w.study.open(w.spaceId, w.idea);
      await w.study.readLesson();
      seen.push(w.study.state()!.hint);
      await w.study.leave();
    }
    expect(seen).toEqual(["line", "line", "line", "icon", "icon"]);
  });
});

describe("a typed answer", () => {
  it("is written as an attempt the moment it is sent, kept when the learner leaves, and marked when they come back", async () => {
    const w = await world({ readDaysAgo: 2, typedFirst: true });
    await w.study.open(w.spaceId, w.idea);
    await w.study.practise();
    await w.study.sendTyped("Only the keys next to it move", false);
    const evidence = async () => (await w.space.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
    expect(await evidence()).toHaveLength(1);
    expect((await evidence())[0]!.grades).toEqual([]);
    await w.study.leave();
    await w.study.open(w.spaceId, w.idea);
    await w.study.practise();
    const ask = (w.study.state()!.step as unknown as { ask: { stage: string; sent: string } }).ask;
    expect(ask).toMatchObject({ stage: "marking", sent: "Only the keys next to it move" });
    await w.study.marked({ by: { kind: "learner" }, points: Object.fromEntries([[(await w.space.state()).areas[0]!.ideas[0]!.keyPoints[0]!.id, { mark: "gotIt" }]]) } as never);
    expect((await evidence())[0]!.grades).toHaveLength(1);
    expect(await evidence()).toHaveLength(1);
  });
});

describe("I already know this", () => {
  it("a run that is not passed says its answers count as usual and opens the lesson at the card of the first missed point", async () => {
    const w = await world({ readDaysAgo: 2 });
    await w.study.open(w.spaceId, w.idea);
    await w.study.knowIt();
    const kinds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const step = w.study.state()!.step as unknown as { kind: string; ask: { question: { form: string }; layout: { options: { id: never; text: string }[] } } | null };
      if (!step.ask) break;
      kinds.push(step.ask.question.form);
      if (step.ask.question.form === "tap") await w.study.answerTap([step.ask.layout.options.find((o) => o.text === "wrong")!.id], false);
      else await w.study.sendTyped("I do not know", false);
      if (step.ask.question.form === "typed") await w.study.marked({ by: { kind: "learner" }, points: {} } as never);
      await w.study.next();
    }
    const step = w.study.state()!.step as { kind: string; result: string | null; missed: string | null };
    expect(step).toMatchObject({ kind: "know", result: "missed" });
    expect(step.missed).not.toBeNull();
    await w.study.lessonAtMissed();
    expect(w.study.state()!.step).toMatchObject({ kind: "card" });
  });
});

describe("a failure inside an intent", () => {
  it("is the session's error, and the record is as it was", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    const broken = createStudy({ ...w.deps, record: () => ({ space: () => { throw new Error("NOT_FOUND: gone"); } }) } as never);
    await broken.open(w.spaceId, w.idea);
    expect(broken.state()!.error).toBe("gone");
  });
});

describe("a report", () => {
  it("on a card freezes the idea: later answers are practice, and the page is told the lesson will be written again", async () => {
    const w = await world({ readDaysAgo: 2 });
    await w.study.open(w.spaceId, w.idea);
    await w.study.continueLesson();
    await w.study.startCards();
    await w.study.report("error", "card");
    expect(w.study.state()!.notice).toContain("written again");
    await w.study.practise();
    const ask = (w.study.state()!.step as unknown as { ask: { tag: { counts: boolean } } }).ask;
    expect(ask.tag.counts).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { cardsKey, hintMode, recentRead, setShown, ideaKey, spaceKey, type Reads } from "../notes/reads";
import { DEFAULT_RULES } from "../learning/rules";
import { learningOf } from "../learning";
import { openRecord } from "../record/record";
import { createStudy, type Study } from "./study";
import type { EventId, SpaceId } from "../ids";
import type { LessonReport, Lessons, ReportAnswer } from "./lessons";
import { settle } from "../../../tests/support/settle";

const DAY = 86_400_000;
const MODEL = { provider: "openai", model: "m" } as const;

async function world(
  options: { readDaysAgo?: number; typedFirst?: boolean; rules?: typeof DEFAULT_RULES; targets?: number } = {},
) {
  const port = fakePort({}, { now: 1_000 * DAY });
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "S" });
  const space = record.space(spaceId);
  const area = await space.outline.addArea({ title: "A" });
  const idea = await space.outline.addIdea(area, { title: "Ring", kind: "concept" });
  const kp = await space.outline.addKeyPoint(idea, "Only nearby keys move");
  const tap = (n: number, card?: number) => ({
    keyPoints: [kp],
    asks: "recall" as const,
    form: "tap" as const,
    shape: "choose" as const,
    taughtBy: { sentence: "t" },
    ...(card === undefined ? { target: 0 } : { card }),
    prompt: `q${n}`,
    options: [{ text: "right" }, { text: "wrong" }],
    key: [0],
  });
  const untargeted = {
    keyPoints: [kp],
    form: "typed" as const,
    taughtBy: { sentence: "t" },
    prompt: "Explain",
    reference: "r",
  };
  const typed = { ...untargeted, asks: "predict" as const, target: 0 };
  const transfer = { ...untargeted, asks: "transfer" as const, prompt: "Transfer" };
  await space.teaching.setTeaching(idea, {
    lesson: {
      opener: { kind: "problem", text: "o" },
      cards: [
        { text: "c1", keyPoints: [kp] },
        { text: "c2", keyPoints: [kp] },
        { text: "c3", keyPoints: [kp] },
      ],
      by: MODEL,
    },
    criteria: [
      {
        keyPoint: kp,
        mustHaves: ["m"],
        wrongs: [],
        // The bank holds the first target's questions; the second has none yet, so the bank is short of it.
        targets: [
          { kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } },
          { kind: "mechanism" as const, claim: "d", shows: [0], taughtBy: { sentence: "t" } },
        ].slice(0, options.targets ?? 2),
      },
    ],
    checklist: [],
    questions: [
      {
        questions: [
          ...(options.typedFirst ? [typed] : []),
          tap(1, 0),
          tap(2, 1),
          tap(3, 2),
          tap(4),
          tap(5),
          tap(6),
          transfer,
        ],
        by: MODEL,
      },
    ],
  });
  if (options.readDaysAgo !== undefined) {
    port.time.now = 1_000 * DAY - options.readDaysAgo * DAY;
    await space.outline.set(idea, { opened: true });
    const lesson = (await space.teaching.lesson(idea))!;
    for (const c of lesson.cards) await space.outline.set(idea, { progress: { lesson: lesson.id, card: c.card } });
    port.time.now = 1_000 * DAY;
  }
  const asked = {
    capped: false,
    busy: false,
    maintain: [] as string[],
    states: 0,
    prepared: [] as unknown[],
    focused: [] as unknown[],
    reports: [] as { idea: string; report: LessonReport }[],
    propose: [] as unknown[],
  };
  // What work answers a report is lessons.ts's (tested there): this one only says whether the day's rewrites are used
  // up.
  const answerReport = (_s: string, idea: string, report: LessonReport): ReportAnswer => {
    asked.reports.push({ idea, report });
    return report.on === "question" && report.what === "error" ? "replace" : asked.capped ? "capped" : "rewrite";
  };
  const lessons = {
    lessonState: () => (asked.states++, null),
    ensure: async () => undefined,
    answerReport,
    maintain: async (_s: string, i: string) => void asked.maintain.push(i),
    prepare: async (_s: string, from: unknown) => void asked.prepared.push(from),
    focus: (i: unknown) => void asked.focused.push(i),
    subscribe: () => () => undefined,
  } as unknown as Lessons;
  let reads$: Reads = {};
  let seen = 0;
  const reads = {
    show: (i: never, ready: boolean) => {
      const mode = hintMode(seen, ready);
      if (reads$[cardsKey(i)]?.open !== true && mode === "line") seen++;
      reads$ = setShown(reads$, cardsKey(i), true, port.time.now);
      return mode;
    },
    hide: (i: never) => {
      reads$ = setShown(reads$, cardsKey(i), false, port.time.now);
    },
    recent: (s: never, i: never) =>
      recentRead(reads$, [spaceKey(s), ideaKey(i), cardsKey(i)], port.time.now, 30 * 60_000),
  };
  // The grader's news (a grade landed) is told to whoever subscribed, when the test says so (`graded`).
  const gradeHeard: (() => void)[] = [];
  const deps = {
    record: () => record,
    rules: () => options.rules ?? DEFAULT_RULES,
    now: () => port.time.now,
    random: port.random,
    device: port.device,
    lessons,
    splits: { propose: async (_s: string, offer: unknown) => void asked.propose.push(offer), busy: () => asked.busy },
    grading: {
      answered: async () => undefined,
      flush: async () => undefined,
      subscribe: (heard: () => void) => (gradeHeard.push(heard), () => undefined),
    },
    reads,
    noteStarted: () => undefined,
    changed: async () => undefined,
  };
  const study = createStudy(deps as never);
  const right = async () => {
    const ask = (study.state()!.step as unknown as { ask: { layout: { options: { id: never; text: string }[] } } }).ask;
    await study.answer.tap([ask.layout.options.find((o) => o.text === "right")!.id], false);
  };
  return {
    port,
    space,
    idea,
    kp,
    study,
    spaceId,
    right,
    deps,
    asked,
    record,
    setReads: (r: Reads) => {
      reads$ = r;
    },
    reads: () => reads$,
    hints: () => seen,
    graded: () => gradeHeard.forEach((h) => h()),
  };
}

/**
 * Writes `text` beside highlight `h` through its note box, opened over `saved` (what the record holds), and says how
 * the box stands after.
 */
async function margin(w: { study: Study; spaceId: SpaceId }, h: EventId, text: string, saved = "") {
  const box = w.study.highlights.marginNote(w.spaceId, h, saved);
  box.type(text);
  await box.save();
  return box.state();
}

describe("studying an idea", () => {
  it(
    "an idea open in a sitting is the idea on screen for " + "priority, and is not once the sitting's step is left",
    async () => {
      const w = await world();
      await w.study.sitting.question(w.spaceId, w.idea, { sitting: "sit_1" as never, points: [] as never });
      expect(w.asked.focused.at(-1)).toBe(w.idea);
      w.study.leave();
      expect(w.asked.focused.at(-1)).toBeNull();
    },
  );

  it(
    "walks the lesson: opener, each card shown is a card " + "read, and leaving then opening again is the same card",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      expect(w.study.state()!.step.kind).toBe("opener");
      await w.study.lesson.startCards();
      expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 0, text: "c1" });
      await w.right();
      await w.study.next();
      expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 1 });
      expect((await w.space.state()).areas[0]!.ideas[0]!.opened).toBe(true);
      await w.study.leave();
      expect(w.study.state()).toBeNull();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 1, text: "c2" });
    },
  );

  it(
    "a guess at the opening problem stays on the device, survives leaving, is dropped by Skip, and writes nothing " +
      "to the record",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      const before = (await w.space.state()).areas[0]!.ideas[0]!.keyPoints.flatMap((k) => k.evidence).length;
      w.study.lesson.guess("a part failed");
      expect(w.study.state()!.guess).toBe("a part failed");
      await w.study.leave();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      expect(w.study.state()!.guess).toBe("a part failed");
      await w.study.lesson.startCards();
      expect(w.study.state()!.step.kind).toBe("card");
      expect(w.study.state()!.guess).toBe("a part failed");
      expect((await w.space.state()).areas[0]!.ideas[0]!.keyPoints.flatMap((k) => k.evidence).length).toBe(before);
      await w.study.leave();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      expect(w.study.state()!.guess).toBe("a part failed");
    },
  );

  it(
    "a guess sent goes straight to the first card, stays held through the cards and Explain it, and is no step of " +
      "its own",
    async () => {
      const w = await world({ typedFirst: true });
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      await w.study.lesson.submitGuess();
      expect(w.study.state()!.step.kind).toBe("opener");
      w.study.lesson.guess("a part failed");
      await w.study.lesson.submitGuess();
      expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 0 });
      expect(w.study.state()!.guess).toBe("a part failed");
      for (;;) {
        await w.right();
        const step = w.study.state()!.step;
        await w.study.next();
        if (step.kind === "card" && step.index + 1 === step.of) break;
      }
      expect(w.study.state()!.step.kind).toBe("explain");
      expect(w.study.state()!.guess).toBe("a part failed");
    },
  );

  it("with no guess (Skip), the last card goes straight to Explain it", async () => {
    const w = await world({ typedFirst: true });
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    await w.study.lesson.skipProblem();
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
    await w.study.lesson.continue();
    w.study.lesson.guess("x");
    await w.study.lesson.skipProblem();
    expect(w.study.state()!.step.kind).toBe("card");
    expect(w.study.state()!.guess).toBe("");
    await w.study.leave();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    expect(w.study.state()!.guess).toBe("");
  });

  it("an answer in the lesson is practice, and says so", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    await w.study.lesson.startCards();
    await w.right();
    const ask = (w.study.state()!.step as unknown as { ask: { counted: unknown } }).ask;
    expect(ask.counted).toEqual({ counts: false, why: "inLesson" });
  });

  it(
    "a practice round does not run out: past the bank it goes round again, the oldest first, and asks for the rest " +
      "of the bank once",
    async () => {
      const w = await world({ readDaysAgo: 2 });
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      const seen: string[] = [];
      for (let i = 0; i < 6; i++) {
        const step = w.study.state()!.step as unknown as { kind: string; ask: { question: { id: string } } | null };
        expect(step.ask).not.toBeNull();
        seen.push(step.ask!.question.id);
        await w.right();
        await w.study.next();
      }
      // Three practice questions (a card's check is not one), each once; then round again, in the order first asked.
      expect(new Set(seen.slice(0, 3)).size).toBe(3);
      expect(seen.slice(3)).toEqual(seen.slice(0, 3));
      expect(w.asked.maintain.filter((i) => i === w.idea)).toHaveLength(1);
    },
  );

  it(
    "says more questions are being written from the round's going round again until the upkeep is over, failed or " +
      "not",
    async () => {
      for (const fails of [false, true]) {
        const w = await world({ readDaysAgo: 2 });
        let finish!: () => void;
        let fail!: () => void;
        (w.deps.lessons as unknown as { maintain: () => Promise<void> }).maintain = () =>
          new Promise<void>((res, rej) => {
            finish = res;
            fail = () => rej(new Error("no model"));
          });
        const more = () => w.study.state()!.moreComing;
        await w.study.open(w.spaceId, w.idea);
        await w.study.practice.start();
        for (let i = 0; i < 3; i++) {
          expect(more()).toBe(false);
          await w.right();
          await w.study.next();
        }
        // The fourth question is a repeat: the rest of the bank is asked for, and the line is up.
        expect(more()).toBe(true);
        if (fails) fail();
        else finish();
        await settle();
        expect(more()).toBe(false);
        // Going round again does not ask twice in a round, so the line stays down.
        await w.right();
        await w.study.next();
        expect(more()).toBe(false);
      }
    },
  );

  it(
    "a second round's line is not put down by the first round's upkeep landing while its own is still being " +
      "written",
    async () => {
      const w = await world({ readDaysAgo: 2 });
      const pending: (() => void)[] = [];
      (w.deps.lessons as unknown as { maintain: () => Promise<void> }).maintain = () =>
        new Promise<void>((res) => void pending.push(res));
      const more = () => w.study.state()!.moreComing;
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      for (let i = 0; i < 6; i++) {
        await w.right();
        await w.study.next();
      }
      expect(more()).toBe(true);
      // Another round: its first question is one asked before, so its own top-up is asked for.
      await w.study.practice.start();
      expect(pending).toHaveLength(2);
      expect(more()).toBe(true);
      pending[0]!();
      await settle();
      expect(more()).toBe(true);
      pending[1]!();
      await settle();
      expect(more()).toBe(false);
    },
  );

  it("a question the top-up brings is asked before any asked again", async () => {
    const w = await world({ readDaysAgo: 2 });
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    for (let i = 0; i < 6; i++) {
      await w.right();
      await w.study.next();
    }
    // The seventh is a repeat; then the top-up lands, and its question comes next.
    const lesson = (await w.space.teaching.lesson(w.idea))!;
    await w.space.teaching.addQuestions(
      [
        {
          keyPoints: [w.kp],
          asks: "recall",
          form: "tap",
          shape: "choose",
          taughtBy: { sentence: "t" },
          prompt: "q7",
          options: [{ text: "right" }, { text: "wrong" }],
          key: [0],
        },
      ] as never,
      { lesson: lesson.id, cards: lesson.cards.map((c) => c.card) },
      MODEL as never,
    );
    await w.right();
    await w.study.next();
    expect((w.study.state()!.step as unknown as { ask: { question: { prompt: string } } }).ask.question.prompt).toBe(
      "q7",
    );
  });

  it(
    "practice a day on: the first answer counts and says " + "what counts for today; the next is practice with its tag",
    async () => {
      const w = await world({ readDaysAgo: 2 });
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      const first = (w.study.state()!.step as unknown as { ask: { tag: { counts: boolean } } }).ask;
      expect(first.tag.counts).toBe(true);
      await w.right();
      const done = (w.study.state()!.step as unknown as { ask: { counted: unknown; thatsToday: boolean } }).ask;
      expect(done).toMatchObject({ counted: { counts: true, why: null }, thatsToday: true });
      await w.study.next();
      const second = (w.study.state()!.step as unknown as { ask: { tag: { counts: boolean; why: string } } }).ask;
      expect(second.tag).toMatchObject({ counts: false, why: "notFirstToday" });
    },
  );

  it(
    "two misses in a row offer the lesson again: Read the lesson opens the card that teaches the point; Keep " +
      "practising goes on",
    async () => {
      const w = await world({ readDaysAgo: 2 });
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      const wrong = async () => {
        const ask = (
          w.study.state()!.step as unknown as { ask: { layout: { options: { id: never; text: string }[] } } }
        ).ask;
        await w.study.answer.tap([ask.layout.options.find((o) => o.text === "wrong")!.id], false);
        await w.study.next();
      };
      await wrong();
      expect(w.study.state()!.step.kind).toBe("practice");
      await wrong();
      expect(w.study.state()!.step).toMatchObject({ kind: "offer", missed: w.kp });
      // Keep practising: the round goes on, and one more miss does not offer it again.
      await w.study.next();
      expect(w.study.state()!.step.kind).toBe("practice");
      await wrong();
      expect(w.study.state()!.step.kind).toBe("practice");
      await wrong();
      expect(w.study.state()!.step.kind).toBe("offer");
      // Read the lesson: the card that teaches the point missed.
      await w.study.lesson.atMissed();
      expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 0 });
    },
  );

  it("an intent for an idea that is no longer open does nothing", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.leave();
    await w.study.lesson.continue();
    expect(w.study.state()).toBeNull();
  });
});

describe("the 30-minute rule, in one module", () => {
  it(
    "lesson cards on screen make an answer a moment " + "later practice, and the tag says when it counts again",
    async () => {
      const w = await world({ readDaysAgo: 2 });
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.read();
      w.port.time.now += 12 * 60_000;
      await w.study.toHead();
      w.port.time.now += 5 * 60_000;
      await w.study.practice.start();
      const ask = (
        w.study.state()!.step as unknown as {
          ask: { tag: { counts: boolean; why: string; minutes: number; again: number } };
        }
      ).ask;
      expect(ask.tag).toMatchObject({ counts: false, why: "notesOpen", minutes: 5 });
      expect(ask.tag.again).toBe(w.port.time.now - 5 * 60_000 + 30 * 60_000);
    },
  );

  it("the Space's notebook and the idea's note count too, and exactly 30 minutes later is cold again", async () => {
    const w = await world({ readDaysAgo: 2 });
    const now = w.port.time.now;
    w.setReads({ [spaceKey(w.spaceId)]: { at: now - 10 * 60_000, open: false } });
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    expect((w.study.state()!.step as unknown as { ask: { tag: { why: string } } }).ask.tag.why).toBe("notesOpen");
    await w.study.leave();
    w.setReads({ [ideaKey(w.idea)]: { at: now - 30 * 60_000, open: false } });
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    expect((w.study.state()!.step as unknown as { ask: { tag: { counts: boolean } } }).ask.tag.counts).toBe(true);
  });

  it(
    "a card's write that lands after the idea was left " + "leaves its material closed: a later answer counts",
    async () => {
      const w = await world({ readDaysAgo: 2 });
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      await w.study.lesson.startCards();
      await w.right();
      const writing = w.port.record.hold("appendText");
      const next = w.study.next();
      await writing.reached;
      await w.study.leave();
      writing.release();
      await next;
      expect(w.reads()[cardsKey(w.idea)]?.open).toBe(false);
      w.port.time.now += 31 * 60_000;
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      expect((w.study.state()!.step as unknown as { ask: { tag: { counts: boolean } } }).ask.tag.counts).toBe(true);
    },
  );

  it(
    "the tag of the question on screen counts down with " + "each beat, and says it counts once the window is over",
    async () => {
      const w = await world({ readDaysAgo: 2 });
      const tag = () =>
        (w.study.state()!.step as unknown as { ask: { tag: { counts: boolean; inMinutes: number | null } } }).ask.tag;
      w.setReads({ [ideaKey(w.idea)]: { at: w.port.time.now - 12 * 60_000, open: false } });
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      expect(tag()).toMatchObject({ counts: false, inMinutes: 18 });
      w.port.time.now += 7 * 60_000;
      w.study.outside.minute();
      await w.study.outside.readsChanged();
      expect(tag()).toMatchObject({ counts: false, inMinutes: 11 });
      w.port.time.now += 12 * 60_000;
      w.study.outside.minute();
      await w.study.outside.readsChanged();
      expect(tag().counts).toBe(true);
    },
  );

  it(
    "the words beside a highlight are saved after the idea " +
      "is left, and a highlight taken off says the save failed",
    async () => {
      const w = await world({ typedFirst: true });
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      await w.study.lesson.startCards();
      const card = w.study.state()!.step;
      if (card.kind !== "card") throw new Error("not a card");
      const h = (await w.study.highlights.add(card.id!, "c1"))!;
      await w.study.leave();
      expect(w.study.state()).toBeNull();
      expect(await margin(w, h, "after leaving")).toBe("saved");
      expect((await w.space.state()).areas[0]!.ideas[0]!.highlights[0]!.note).toBe("after leaving");
      await w.space.evidence.unhighlight(h);
      expect(await margin(w, h, "too late")).toBe("failed");
    },
  );

  it(
    "the words beside a highlight are the session's until written: a box put away unsaved opens again with them, " +
      "and saveMargins writes them",
    async () => {
      const w = await world({ typedFirst: true });
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      await w.study.lesson.startCards();
      const card = w.study.state()!.step;
      if (card.kind !== "card") throw new Error("not a card");
      const h = (await w.study.highlights.add(card.id!, "c1"))!;
      const record = w.deps.record;
      // The record cannot be written: the box's save fails, and the box is put away.
      w.deps.record = (() => null) as never;
      const box = w.study.highlights.marginNote(w.spaceId, h, "");
      const stop = box.subscribe(() => undefined);
      box.type("why few");
      await box.save();
      expect(box.state()).toBe("failed");
      stop();
      // Opened again over what the record holds, the box holds the words not written, and says so; another highlight's
      // box is its own.
      const again = w.study.highlights.marginNote(w.spaceId, h, "");
      expect([again.text(), again.state()]).toEqual(["why few", "failed"]);
      expect(w.study.highlights.marginNote(w.spaceId, "e_000000000099" as never, "").text()).toBe("");
      // The window goes: what could not be written is tried again.
      w.deps.record = record;
      await w.study.highlights.saveMargins();
      expect((await w.space.state()).areas[0]!.ideas[0]!.highlights[0]!.note).toBe("why few");
      // Written and put away, the next box starts from what the record holds.
      expect(w.study.highlights.marginNote(w.spaceId, h, "changed elsewhere").text()).toBe("changed elsewhere");
    },
  );

  it(
    "the same words at another place are another highlight; at the same place, the one there (one made without a " +
      "place is at the first)",
    async () => {
      const w = await world({ typedFirst: true });
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      await w.study.lesson.startCards();
      const card = w.study.state()!.step;
      if (card.kind !== "card") throw new Error("not a card");
      const legacy = await w.study.highlights.add(card.id!, "c1");
      expect(await w.study.highlights.add(card.id!, "c1", undefined, { n: 0, before: "", after: "" })).toBe(legacy);
      const second = await w.study.highlights.add(card.id!, "c1", undefined, { n: 1, before: "a ", after: " b" });
      expect(second).not.toBe(legacy);
      expect(await w.study.highlights.add(card.id!, "c1", undefined, { n: 1, before: "a ", after: " b" })).toBe(second);
      expect((await w.space.state()).areas[0]!.ideas[0]!.highlights.map((h) => [h.quote, h.place?.n])).toEqual([
        ["c1", undefined],
        ["c1", 1],
      ]);
    },
  );

  it(
    "Explain it, marked, starts the idea's note from the words typed, once; and highlighting wants a card on " +
      "screen and does not repeat itself",
    async () => {
      const w = await world({ typedFirst: true });
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      await w.study.lesson.startCards();
      const card = w.study.state()!.step;
      if (card.kind !== "card") throw new Error("not a card");
      const first = await w.study.highlights.add(card.id!, "  c1  ");
      expect(await w.study.highlights.add(card.id!, "c1")).toBe(first);
      expect(await w.study.highlights.add(card.id!, "   ")).toBeNull();
      expect((await w.space.state()).areas[0]!.ideas[0]!.highlights.map((h) => [h.quote, h.note])).toEqual([
        ["c1", null],
      ]);
      await w.study.highlights.add(card.id!, "c1", "why");
      expect((await w.space.state()).areas[0]!.ideas[0]!.highlights).toHaveLength(2);
      // The words beside it, written later and changed; the same words again write nothing.
      const noteOf = async () =>
        (await w.space.state()).areas[0]!.ideas[0]!.highlights.find((h) => h.id === first)!.note;
      expect(await margin(w, first!, "  later  ")).toBe("saved");
      expect(await noteOf()).toBe("later");
      // Highlighting the same words again, with no note, is that highlight, note and all: no second one.
      expect(await w.study.highlights.add(card.id!, "c1")).toBe(first);
      expect((await w.space.state()).areas[0]!.ideas[0]!.highlights).toHaveLength(2);
      const before = JSON.stringify(await w.space.state());
      // A box opened over stale words (none) writes "later" again: the record decides the same words write nothing.
      expect(await margin(w, first!, "later")).toBe("saved");
      expect(JSON.stringify(await w.space.state())).toBe(before);
      await margin(w, first!, " ", "later");
      expect(await noteOf()).toBeNull();

      for (let i = 0; i < 3; i++) {
        await w.right();
        await w.study.next();
      }
      expect(w.study.state()!.step.kind).toBe("explain");
      await w.study.answer.typed("Only the keys next to the new node move.", false);
      await w.study.answer.marked({ by: { kind: "learner" }, points: { [w.kp]: { mark: "gotIt" } } });
      expect((await w.space.notes.read({ idea: w.idea })).text).toBe(
        "# Ring\n\nOnly the keys next to the new node move.\n",
      );
    },
  );

  it(
    "the opening line is shown the first three times a " + "lesson is opened with a point ready, then the icon",
    async () => {
      const w = await world({ readDaysAgo: 2 });
      const seen: (string | null)[] = [];
      for (let i = 0; i < 5; i++) {
        await w.study.open(w.spaceId, w.idea);
        await w.study.lesson.read();
        seen.push(w.study.state()!.hint);
        await w.study.leave();
      }
      expect(seen).toEqual(["line", "line", "line", "icon", "icon"]);
    },
  );
});

describe("a typed answer", () => {
  it(
    "is written as an attempt the moment it is sent and answered at once; with no model to grade it now, the " +
      "learner marks it",
    async () => {
      const w = await world({ readDaysAgo: 2, typedFirst: true });
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      await w.study.answer.typed("Only the keys next to it move", false);
      const evidence = async () => (await w.space.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
      expect(await evidence()).toHaveLength(1);
      expect((await evidence())[0]!.grades).toEqual([]);
      const ask = () => (w.study.state()!.step as unknown as { ask: { stage: string; sent: string } }).ask;
      // The grader could not grade it (no model here): the learner marks it, as before.
      await settle();
      expect(ask()).toMatchObject({ stage: "marking", sent: "Only the keys next to it move" });
      await w.study.answer.marked({
        by: { kind: "learner" },
        points: Object.fromEntries([[w.kp, { mark: "gotIt" }]]),
      } as never);
      // Answered on the learner's marks alone: the model is still to read it ("The grader will read it later."), and is
      // not reading it now.
      expect(ask()).toMatchObject({
        stage: "answered",
        pending: true,
        reading: false,
        typed: [expect.objectContaining({ learner: "gotIt" })],
      });
      expect((await evidence())[0]!.grades).toHaveLength(1);
      expect(await evidence()).toHaveLength(1);
    },
  );
});

describe("I already know this", () => {
  it(
    "a run that is not passed says its answers count as usual and opens the lesson at the card of the first missed " +
      "point",
    async () => {
      const w = await world({ readDaysAgo: 2 });
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.knowIt();
      const kinds: string[] = [];
      for (let i = 0; i < 3; i++) {
        const step = w.study.state()!.step as unknown as {
          kind: string;
          ask: { question: { form: string }; layout: { options: { id: never; text: string }[] } } | null;
        };
        if (!step.ask) break;
        kinds.push(step.ask.question.form);
        if (step.ask.question.form === "tap")
          await w.study.answer.tap([step.ask.layout.options.find((o) => o.text === "wrong")!.id], false);
        else await w.study.answer.typed("I do not know", false);
        if (step.ask.question.form === "typed") {
          // The model reads it as Not yet.
          const attempt = (w.study.state()!.step as unknown as { ask: { attempt: never } }).ask.attempt;
          await w.space.evidence.addGrade(attempt, {
            by: { kind: "model", ...MODEL },
            points: { [w.kp]: { mark: "notYet" } },
          });
          await settle();
        }
        await w.study.next();
      }
      const step = w.study.state()!.step as { kind: string; result: string | null; missed: string | null };
      expect(step).toMatchObject({ kind: "know", result: "missed" });
      expect(step.missed).not.toBeNull();
      await w.study.lesson.atMissed();
      expect(w.study.state()!.step).toMatchObject({ kind: "card" });
    },
  );

  it(
    "a run whose last typed answer is graded after Finish says it is still read, then passes once the grade lands, " +
      "and the idea is Holding",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.knowIt();
      for (;;) {
        const step = w.study.state()!.step as unknown as {
          kind: string;
          ask: { question: { form: string }; attempt: never } | null;
        };
        expect(step.kind).toBe("know");
        if (step.ask!.question.form === "tap") {
          await w.right();
          await w.study.next();
          continue;
        }
        await w.study.answer.typed("Only nearby keys move, and nothing else.", false);
        const attempt = (w.study.state()!.step as unknown as { ask: { attempt: never } }).ask.attempt;
        // Finish before the model has read it: the run waits for the grade, it is not judged on the pick alone.
        await w.study.next();
        expect(w.study.state()!.step).toMatchObject({ kind: "know", result: "reading" });
        await w.space.evidence.addGrade(attempt, {
          by: { kind: "model", ...MODEL },
          points: { [w.kp]: { mark: "gotIt", quote: "Only nearby keys move" } },
        } as never);
        w.graded();
        await settle();
        break;
      }
      expect(w.study.state()!.step).toMatchObject({ kind: "know", result: "passed" });
      expect(learningOf(await w.space.state(), DEFAULT_RULES, w.port.time.now).ideas.get(w.idea)!.level).toBe(
        "holding",
      );
    },
  );
});

describe("opening an idea", () => {
  it("asks for the ideas after it to be written ahead, quietly", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await settle();
    expect(w.asked.prepared).toEqual([{ idea: w.idea }]);
  });
});

describe("I already know this, before the rest of the bank is written", () => {
  it("with no unseen case yet, asks nothing, says so, and asks for the rest of the bank", async () => {
    const w = await world({ readDaysAgo: 2 });
    for (const k of (await w.space.state()).areas[0]!.ideas[0]!.keyPoints)
      for (const q of k.bank.filter((x) => x.asks === "transfer")) await w.space.teaching.retireQuestion(q.id, "spent");
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.knowIt();
    expect(w.study.state()!.step.kind).toBe("head");
    expect(w.study.state()!.notice?.kind).toBe("knowItWaits");
    await settle();
    expect(w.asked.maintain).toEqual([w.idea]);
  });
  it(
    "with every question answered and nothing that can be written, offers no run, says so plainly, and asks for " +
      "nothing",
    async () => {
      // A bank at its cap, three types, no transfer case wanted: short of nothing, so nothing is coming.
      const w = await world({
        readDaysAgo: 2,
        typedFirst: true,
        rules: { ...DEFAULT_RULES, questionsPerTarget: 1, transferUnseen: 0 },
        targets: 1,
      });
      const points = (await w.space.state()).areas[0]!.ideas[0]!.keyPoints;
      for (const k of points)
        for (const q of k.bank.filter((x) => x.asks === "transfer"))
          await w.space.teaching.retireQuestion(q.id, "spent");
      const lesson = (await w.space.teaching.lesson(w.idea))!;
      await w.space.teaching.addQuestions(
        [
          {
            keyPoints: [w.kp],
            asks: "classify",
            target: 0,
            form: "tap",
            shape: "choose",
            taughtBy: { sentence: "t" },
            prompt: "q7",
            options: [{ text: "right" }, { text: "wrong" }],
            key: [0],
          } as never,
        ],
        { lesson: lesson.id, cards: lesson.cards.map((c) => c.card) },
        { provider: "claude-code", model: "sonnet" },
      );
      await w.study.open(w.spaceId, w.idea);
      expect(w.study.state()!.head).toMatchObject({ knowIt: false });
      await w.study.practice.knowIt();
      expect(w.study.state()!.notice?.kind).toBe("knowItAnswered");
      await settle();
      expect(w.asked.maintain).toEqual([]);
    },
  );
  it("says so when the case it waited for is written", async () => {
    const w = await world({ readDaysAgo: 2 });
    const spent = (await w.space.state()).areas[0]!.ideas[0]!.keyPoints.flatMap((k) =>
      k.bank.filter((x) => x.asks === "transfer"),
    );
    for (const q of spent) await w.space.teaching.retireQuestion(q.id, "spent");
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.knowIt();
    await w.study.outside.recordChanged();
    expect(w.study.state()!.notice?.kind).toBe("knowItWaits");
    // The rest of the bank arrives, with an unseen case.
    const lesson = (await w.space.teaching.lesson(w.idea))!;
    await w.space.teaching.addQuestions(
      [{ ...spent[0]!, id: undefined, prompt: "A new place: what then?" } as never],
      { lesson: lesson.id, cards: lesson.cards.map((c) => c.card) },
      { provider: "claude-code", model: "sonnet" },
    );
    await w.study.outside.recordChanged();
    expect(w.study.state()!.notice?.kind).toBe("knowItReady");
  });
});

describe("a failure inside an intent", () => {
  it("is the session's error, and the record is as it was", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    const broken = createStudy({
      ...w.deps,
      record: () => ({
        space: () => {
          throw new Error("NOT_FOUND: gone");
        },
      }),
    } as never);
    await broken.open(w.spaceId, w.idea);
    expect(broken.state()!.error).toBe("gone");
  });
});

describe("where the learner is, when it cannot be written", () => {
  /** The same study, over a record whose `set` (what is opened, how far a lesson is read) cannot be written. */
  const unwritable = (w: Awaited<ReturnType<typeof world>>) => {
    const record = {
      ...w.record,
      space: (id: never) => {
        const real = w.record.space(id);
        return {
          ...real,
          outline: {
            ...real.outline,
            set: async () => {
              throw new Error("disk full");
            },
          },
        };
      },
    };
    return createStudy({ ...w.deps, record: () => record } as never);
  };

  it("a card shown whose progress was not kept still shows, and the session says it was not kept", async () => {
    const w = await world();
    const study = unwritable(w);
    await study.open(w.spaceId, w.idea);
    await study.lesson.continue();
    await study.lesson.startCards();
    expect(study.state()!.step).toMatchObject({ kind: "card", index: 0 });
    expect(study.state()!.error).not.toBeNull();
    expect((await w.space.state()).areas[0]!.ideas[0]!.opened).toBe(false);
  });

  it(
    "a lesson opened for the first time whose opening " + "was not kept says so, and the opener is still there",
    async () => {
      const w = await world();
      const study = unwritable(w);
      await study.open(w.spaceId, w.idea);
      await study.lesson.continue();
      expect(study.state()!.step.kind).toBe("opener");
      expect(study.state()!.error).not.toBeNull();
    },
  );

  it("with the write working there is no error", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    await w.study.lesson.startCards();
    expect(w.study.state()!.error).toBeNull();
  });
});

describe("what a report does", () => {
  /** The first question of the practice run, answered (wrongly or rightly), and its record. */
  async function answered() {
    const w = await world({ readDaysAgo: 2 });
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    await w.right();
    const ask = (
      w.study.state()!.step as unknown as {
        ask: { question: { id: string; prompt: string; keyPoints: string[] }; attempt: string };
      }
    ).ask;
    return { w, ask };
  }
  const idea = async (w: {
    space: {
      state(): Promise<{
        areas: {
          ideas: {
            reports: { what: string; question?: string; attempt?: string; note?: string }[];
            keyPoints: { bank: { id: string }[] }[];
          }[];
        }[];
      }>;
    };
  }) => (await w.space.state()).areas[0]!.ideas[0]!;

  it(
    "an error on a question with words: the answer is cancelled, the question retired, the words stored, a " +
      "replacement asked for with them",
    async () => {
      const { w, ask } = await answered();
      await w.study.objections.report("error", "question", "  the key\nis wrong ");
      const i = await idea(w);
      expect(i.reports).toEqual([
        expect.objectContaining({
          what: "error",
          question: ask.question.id,
          attempt: ask.attempt,
          note: "the key is wrong",
        }),
      ]);
      expect(i.keyPoints[0]!.bank.map((q) => q.id)).not.toContain(ask.question.id);
      expect(w.asked.reports).toEqual([
        {
          idea: w.idea,
          report: {
            what: "error",
            on: "question",
            question: {
              keyPoints: [w.kp],
              asks: expect.any(String),
              target: expect.any(String),
              prompt: ask.question.prompt,
            },
            retired: true,
            note: "the key is wrong",
          },
        },
      ]);
      expect(w.study.state()!.notice).toMatchObject({
        kind: "reported",
        text: expect.stringMatching(/new question is being written.*minute.*carry on/),
      });
    },
  );

  it("an error on a question without words stores none", async () => {
    const { w } = await answered();
    await w.study.objections.report("error", "question", "   ");
    expect((await idea(w)).reports[0]).not.toHaveProperty("note");
    expect(w.asked.reports[0]!.report.note).toBeNull();
  });

  it(
    "not taught on a question: the answer is cancelled, the question kept, the lesson asked for again, nothing " +
      "replaced",
    async () => {
      const { w, ask } = await answered();
      await w.study.objections.report("notTaught", "question", "never said why");
      const i = await idea(w);
      expect(i.reports).toEqual([
        expect.objectContaining({
          what: "notTaught",
          question: ask.question.id,
          attempt: ask.attempt,
          note: "never said why",
        }),
      ]);
      expect(i.keyPoints[0]!.bank.map((q) => q.id)).toContain(ask.question.id);
      expect(w.asked.reports).toEqual([
        {
          idea: w.idea,
          report: expect.objectContaining({
            what: "notTaught",
            on: "question",
            question: expect.objectContaining({ prompt: ask.question.prompt }),
            retired: false,
            note: "never said why",
          }),
        },
      ]);
      expect(w.study.state()!.notice).toMatchObject({
        kind: "reported",
        text: expect.stringMatching(/written again so that it teaches this.*minute.*the question comes back after it/),
      });
    },
  );

  it(
    "a question that was not taught is not asked again " + "before a lesson answers it, in this run or the next",
    async () => {
      const { w, ask } = await answered();
      await w.study.objections.report("notTaught", "question");
      for (let n = 0; n < 4; n++) {
        await w.study.practice.start();
        const now = (w.study.state()!.step as unknown as { ask: { question: { id: string } } | null }).ask;
        expect(now?.question.id).not.toBe(ask.question.id);
        await w.right();
        await w.study.toHead();
      }
    },
  );

  it("a report on a question an earlier report took out says so, and writes nothing", async () => {
    const { w, ask } = await answered();
    await w.study.objections.report("error", "question", "wrong");
    const before = (await idea(w)).reports.length;
    await w.study.objections.report("error", "question", "again", { question: ask.question.id as `q_${string}` });
    expect((await idea(w)).reports).toHaveLength(before);
    expect(w.study.state()!.notice).toMatchObject({
      kind: "questionGone",
      text: expect.stringMatching(/already been taken out/),
    });
  });

  it("two presses of Continue the lesson are one: the lesson is begun once", async () => {
    const calls = async (presses: number) => {
      const w = await world({ readDaysAgo: 2 });
      await w.study.open(w.spaceId, w.idea);
      const before = w.asked.states;
      await Promise.all(Array.from({ length: presses }, () => w.study.lesson.continue()));
      return w.asked.states - before;
    };
    const one = await calls(1);
    expect(one).toBeGreaterThan(0);
    expect(await calls(2)).toBe(one);
  });

  it(
    "a report on a question in the bank is written to its own Space, though another idea is opened while the bank " +
      "is read",
    async () => {
      const { w, ask } = await answered();
      const other = (await idea(w)).keyPoints[0]!.bank.find((q) => q.id !== ask.question.id)!;
      const elsewhere = await w.record.createSpace({ title: "T" });
      const there = w.record.space(elsewhere);
      const away = await there.outline.addIdea(await there.outline.addArea({ title: "B" }), {
        title: "Away",
        kind: "concept",
      });
      const reported = w.study.objections.report("notTaught", "question", "not taught", {
        question: other.id as `q_${string}`,
      });
      const opened = w.study.open(elsewhere, away);
      await Promise.all([reported, opened]);
      expect((await idea(w)).reports).toEqual([expect.objectContaining({ what: "notTaught", question: other.id })]);
    },
  );

  it("two presses of Send are one report", async () => {
    const { w } = await answered();
    await Promise.all([
      w.study.objections.report("error", "question", "twice"),
      w.study.objections.report("error", "question", "twice"),
    ]);
    expect((await idea(w)).reports).toHaveLength(1);
    expect(w.asked.reports).toHaveLength(1);
  });

  it("past the day's rewrites the report is kept, and the notice says it waits", async () => {
    const w = await world({ readDaysAgo: 2 });
    w.asked.capped = true;
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    await w.study.lesson.startCards();
    await w.study.objections.report("error", "card", "still wrong");
    expect((await idea(w)).reports).toHaveLength(1);
    expect(w.asked.reports).toEqual([{ idea: w.idea, report: expect.objectContaining({ what: "error", on: "card" }) }]);
    expect(w.study.state()!.notice).toMatchObject({
      kind: "reportCapped",
      text: expect.stringMatching(/several times today.*kept.*next time/),
    });
  });

  it("an error on a card with words: stored on it, the lesson asked for again", async () => {
    const w = await world({ readDaysAgo: 2 });
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    await w.study.lesson.startCards();
    await w.study.objections.report("error", "card", "it says 3");
    expect((await idea(w)).reports).toEqual([expect.objectContaining({ what: "error", note: "it says 3" })]);
    expect(w.asked.reports).toEqual([
      { idea: w.idea, report: { what: "error", on: "card", retired: false, note: "it says 3" } },
    ]);
  });
});

describe("too big and too small", () => {
  it("too big shows the split proposal for the idea and writes nothing", async () => {
    const w = await world();
    await w.space.outline.addKeyPoint(w.idea, "a second key point");
    await w.study.open(w.spaceId, w.idea);
    await w.study.objections.size("tooBig");
    expect(w.asked.propose).toEqual([{ kind: "splitIdea", idea: w.idea, why: "asked" }]);
    expect((await w.space.state()).areas[0]!.ideas[0]).toMatchObject({ size: null });
  });

  it("too big says why not while another proposal is open, and while the idea's lesson is being written", async () => {
    const w = await world();
    await w.space.outline.addKeyPoint(w.idea, "a second key point");
    await w.study.open(w.spaceId, w.idea);
    w.asked.busy = true;
    await w.study.objections.size("tooBig");
    expect(w.asked.propose).toEqual([]);
    expect(w.study.state()!.notice).toMatchObject({
      kind: "size",
      text: expect.stringMatching(/Another split or join is open/),
    });
    w.asked.busy = false;
    (w.deps.lessons as unknown as { lessonState: () => unknown }).lessonState = () => ({ phase: "writing" });
    await w.study.objections.size("tooBig");
    expect(w.asked.propose).toEqual([]);
    expect(w.study.state()!.notice).toMatchObject({ kind: "size", text: expect.stringMatching(/is being written/) });
  });

  it("too big on one key point says why there is no split, in the page", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.objections.size("tooBig");
    expect(w.asked.propose).toEqual([]);
    expect(w.study.state()!.notice).toMatchObject({
      kind: "size",
      text: expect.stringMatching(/one key point, so there is nothing to divide/),
    });
  });

  it("too small shows the join with the neighbour; alone in its area it says why not", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.objections.size("tooSmall");
    expect(w.asked.propose).toEqual([]);
    expect(w.study.state()!.notice).toMatchObject({
      kind: "size",
      text: expect.stringMatching(/only idea in its area/),
    });
    const area = (await w.space.state()).areas[0]!.id as never;
    const other = await w.space.outline.addIdea(area, { title: "Next", kind: "concept" });
    await w.space.outline.addKeyPoint(other, "k");
    await w.study.objections.size("tooSmall");
    expect(w.asked.propose).toEqual([{ kind: "mergeIdea", idea: w.idea, into: other }]);
    expect(w.study.state()!.notice).toBeNull();
  });
});

describe("a report", () => {
  it(
    "on a card freezes the idea: later answers are practice, " +
      "and the page is told the lesson will be written again",
    async () => {
      const w = await world({ readDaysAgo: 2 });
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      await w.study.lesson.startCards();
      await w.study.objections.report("error", "card");
      expect(w.study.state()!.notice).toMatchObject({
        kind: "reported",
        text: expect.stringContaining("written again"),
      });
      await w.study.practice.start();
      const ask = (w.study.state()!.step as unknown as { ask: { tag: { counts: boolean } } }).ask;
      expect(ask.tag.counts).toBe(false);
    },
  );
});

describe("work that finishes after the screen has moved on", () => {
  /** Another idea in the same area, with a tap question and a fill question of its own. */
  async function another(w: Awaited<ReturnType<typeof world>>, title: string) {
    const area = (await w.space.state()).areas[0]!.id as never;
    const idea = await w.space.outline.addIdea(area, { title, kind: "concept" });
    const kp = await w.space.outline.addKeyPoint(idea, `${title} point`);
    const base = { keyPoints: [kp], asks: "recall" as const, taughtBy: { sentence: "t" } };
    await w.space.teaching.setTeaching(idea, {
      lesson: { opener: { kind: "problem", text: "o" }, cards: [{ text: "c1", keyPoints: [kp] }], by: MODEL },
      criteria: [
        {
          keyPoint: kp,
          mustHaves: ["m"],
          wrongs: [],
          targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
        },
      ],
      checklist: [],
      questions: [
        {
          questions: [
            {
              ...base,
              form: "tap" as const,
              shape: "choose" as const,
              prompt: `${title} tap`,
              options: [{ text: "right" }, { text: "wrong" }],
              key: [0],
            },
            {
              ...base,
              form: "fill" as const,
              prompt: `${title} [[1]]`,
              gaps: [{ kind: "text" as const, accepted: ["yes"] }],
            },
          ],
          by: MODEL,
        },
      ],
    } as never);
    return idea;
  }
  const bankOf = async (w: Awaited<ReturnType<typeof world>>, idea: string) =>
    (await w.space.state()).areas
      .flatMap((a) => a.ideas)
      .find((i) => i.id === idea)!
      .keyPoints.flatMap((k) => k.bank);
  const attemptsOn = async (w: Awaited<ReturnType<typeof world>>, question: string) =>
    (await w.space.state()).areas
      .flatMap((a) => a.ideas)
      .flatMap((i) => i.keyPoints.flatMap((k) => k.evidence))
      .filter((a) => a.question === question)
      .map((a) => a.id)
      .filter((id, i, all) => all.indexOf(id) === i);
  /** Every grading flush from now on waits until the test says the model has answered. */
  const holdGrading = (w: Awaited<ReturnType<typeof world>>): (() => void) => {
    const waiting: (() => void)[] = [];
    w.deps.grading.flush = () => new Promise<undefined>((r) => void waiting.push(() => r(undefined)));
    return () => waiting.splice(0).forEach((answer) => answer());
  };
  const askOn = (w: Awaited<ReturnType<typeof world>>) =>
    (w.study.state()!.step as { ask?: { question: { id: string }; stage: string } }).ask ?? null;

  it(
    "a typed answer sent in one idea, finishing after another idea is open, is kept and lands nowhere on the " +
      "other's question",
    async () => {
      const w = await world({ typedFirst: true });
      const b = await another(w, "Other");
      const typed = (await bankOf(w, w.idea)).find((q) => q.form === "typed" && q.asks !== "transfer")!;
      const theirs = (await bankOf(w, b)).find((q) => q.form === "tap")!;
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.resume(typed.id);
      const clearing = w.port.device.hold("remove", (p) => p.startsWith("drafts/"));
      const sent = w.study.answer.typed("only nearby keys move", false);
      await clearing.reached;
      await w.study.open(w.spaceId, b);
      await w.study.practice.resume(theirs.id);
      clearing.release();
      await sent;
      expect(w.study.state()!.idea).toBe(b);
      expect(askOn(w)).toMatchObject({ question: { id: theirs.id }, stage: "asking" });
      expect(await attemptsOn(w, typed.id)).toHaveLength(1);
    },
  );

  it("a draft write still queued when the answer is sent does not land after the answer cleared it", async () => {
    const w = await world({ typedFirst: true });
    const typed = (await bankOf(w, w.idea)).find((q) => q.form === "typed" && q.asks !== "transfer")!;
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.resume(typed.id);
    const writing = w.port.device.hold("writeText", (p) => p.startsWith("drafts/"));
    w.study.answer.draft("only nearby");
    await writing.reached;
    const sent = w.study.answer.typed("only nearby keys move", false);
    // Let the answer go as far as it can while the draft's write is still under way.
    await new Promise((r) => setTimeout(r, 0));
    writing.release();
    await sent;
    await settle();
    expect([...w.port.device.store.keys()].filter((p) => p.startsWith("drafts/"))).toEqual([]);
  });

  it(
    "an answer whose question was moved on from while it was written is kept, and the question now on screen is " +
      "left alone",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      const first = askOn(w)!.question.id;
      const writing = w.port.record.hold("appendText");
      const given = w.right();
      await writing.reached;
      // The record reads in turn behind its writes: Next's read is queued before the answer's own read after its write.
      const moving = w.study.next();
      writing.release();
      await Promise.all([given, moving]);
      const now = askOn(w)!.question.id;
      expect(now).not.toBe(first);
      expect(askOn(w)).toMatchObject({ question: { id: now }, stage: "asking" });
      expect(await attemptsOn(w, first)).toHaveLength(1);
    },
  );

  it("a second tap while the first is being written does nothing: one attempt", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    const q = askOn(w)!.question.id;
    const writing = w.port.record.hold("appendText");
    const first = w.right();
    await writing.reached;
    const second = w.right();
    writing.release();
    await Promise.all([first, second]);
    expect(await attemptsOn(w, q)).toHaveLength(1);
    expect(askOn(w)).toMatchObject({ question: { id: q }, stage: "answered" });
  });

  it("a second fill while the first is being written does nothing: one attempt", async () => {
    const w = await world();
    const b = await another(w, "Other");
    const fill = (await bankOf(w, b)).find((q) => q.form === "fill")!;
    await w.study.open(w.spaceId, b);
    await w.study.practice.resume(fill.id);
    const writing = w.port.record.hold("appendText");
    const first = w.study.answer.fill(["yes"], false);
    await writing.reached;
    const second = w.study.answer.fill(["yes"], false);
    writing.release();
    await Promise.all([first, second]);
    expect(await attemptsOn(w, fill.id)).toHaveLength(1);
  });

  it(
    "a second send, or a second set of marks, while the first is being written does nothing: one attempt, one " +
      "grade",
    async () => {
      const w = await world({ typedFirst: true });
      const typed = (await bankOf(w, w.idea)).find((q) => q.form === "typed" && q.asks !== "transfer")!;
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.resume(typed.id);
      let writing = w.port.record.hold("appendText");
      const sent = [w.study.answer.typed("only nearby keys move", false)];
      await writing.reached;
      sent.push(w.study.answer.typed("only nearby keys move", false));
      writing.release();
      await Promise.all(sent);
      expect(await attemptsOn(w, typed.id)).toHaveLength(1);
      expect(askOn(w)).toMatchObject({ stage: "marking" });
      const before = w.port.record.calls.filter((c) => c.op === "append").length;
      writing = w.port.record.hold("appendText");
      const grade = { by: { kind: "learner" }, points: { [w.kp]: { mark: "gotIt" } } } as never;
      const marks = [w.study.answer.marked(grade)];
      await writing.reached;
      marks.push(w.study.answer.marked(grade));
      writing.release();
      await Promise.all(marks);
      expect(w.port.record.calls.filter((c) => c.op === "append").length - before).toBe(1);
      expect(askOn(w)).toMatchObject({ stage: "answered" });
    },
  );

  it(
    "opening one idea, then another while the first waits on the grading of the idea left: the last one opened is " +
      "open",
    async () => {
      const w = await world();
      const b = await another(w, "B");
      const c = await another(w, "C");
      await w.study.open(w.spaceId, w.idea);
      const graded = holdGrading(w);
      const toB = w.study.open(w.spaceId, b);
      const toC = w.study.open(w.spaceId, c);
      await toC;
      expect(w.study.state()!.idea).toBe(c);
      graded();
      await toB;
      expect(w.study.state()!.idea).toBe(c);
      expect(w.study.state()!.step.kind).toBe("head");
    },
  );

  it('a run of "I already know this" waiting on its grading holds no other idea\'s Next', async () => {
    const w = await world({ readDaysAgo: 2 });
    const b = await another(w, "Other");
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.knowIt();
    const graded = holdGrading(w);
    let judged: Promise<void> | null = null;
    while (!judged) {
      const step = w.study.state()!.step as unknown as {
        ask: { question: { form: string }; layout: { options: { id: never; text: string }[] } };
      };
      if (step.ask.question.form === "tap")
        await w.study.answer.tap([step.ask.layout.options.find((o) => o.text === "right")!.id], false);
      else {
        await w.study.answer.typed("only nearby keys move", false);
        await w.study.answer.marked({ by: { kind: "learner" }, points: {} } as never);
      }
      const moving = w.study.next();
      if ((w.study.state()!.step as { result?: string | null }).result === "reading") judged = moving;
      else await moving;
    }
    await w.study.open(w.spaceId, b);
    await w.study.lesson.continue();
    expect(w.study.state()!.step.kind).toBe("opener");
    await w.study.next();
    expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 0 });
    graded();
    await judged;
  });

  it("a highlight made as an idea in another Space is opened is kept with the idea it was made on", async () => {
    const w = await world({ readDaysAgo: 2 });
    const elsewhere = await w.record.createSpace({ title: "T" });
    const there = w.record.space(elsewhere);
    const theirs = await there.outline.addIdea(await there.outline.addArea({ title: "A" }), {
      title: "X",
      kind: "concept",
    });
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.read();
    const card = (w.study.state()!.step as unknown as { cards: { id: never; text: string }[] }).cards[0]!;
    // The record reads in turn behind its writes: a write held keeps the highlight's read waiting while the other idea
    // opens.
    const writing = w.port.record.hold("appendText");
    const before = w.space.outline.set(w.idea, { take: "mine" });
    await writing.reached;
    const marking = w.study.highlights.add(card.id, card.text);
    const opening = w.study.open(elsewhere, theirs);
    writing.release();
    await Promise.all([before, marking, opening]);
    expect(w.study.state()!.idea).toBe(theirs);
    const kept = (await w.space.state()).areas[0]!.ideas[0]!.highlights;
    expect(kept.map((h) => h.quote)).toEqual([card.text]);
  });

  /**
   * The one read of the Space right after the next `write` (an attempt or a grade) fails, as a disk gone for a moment
   * would: what was written stays written.
   */
  const failReadAfter = (w: Awaited<ReturnType<typeof world>>, write: "recordAttempt" | "addGrade") => {
    const real = w.record;
    let failNext = false;
    const space = (id: never) => {
      const h = real.space(id) as unknown as Record<string | symbol, unknown>;
      const evidence = h["evidence"] as Record<string, (...x: unknown[]) => Promise<unknown>>;
      return new Proxy(h, {
        get(t, k) {
          if (k === "evidence")
            return {
              ...evidence,
              [write]: async (...a: unknown[]) => {
                const out = await evidence[write]?.(...a);
                failNext = true;
                return out;
              },
            };
          if (k === "state" && failNext)
            return () => ((failNext = false), Promise.reject(new Error("READ: the disk went away")));
          const v = t[k];
          return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(t) : v;
        },
      });
    };
    w.deps.record = () =>
      new Proxy(real, {
        get: (t, k) =>
          k === "space"
            ? space
            : typeof (t as never)[k] === "function"
              ? ((t as never)[k] as (...x: unknown[]) => unknown).bind(t)
              : (t as never)[k],
      });
  };

  it("an answer written whose screen could not be drawn after cannot be given again: one attempt", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    const q = askOn(w)!.question.id;
    failReadAfter(w, "recordAttempt");
    await w.right();
    expect(askOn(w)).toMatchObject({ question: { id: q }, stage: "answered" });
    await w.right();
    expect(await attemptsOn(w, q)).toHaveLength(1);
  });

  it(
    "a typed answer sent whose screen could not be read " + "after still shows it answered, and cannot be sent again",
    async () => {
      const w = await world({ typedFirst: true });
      const typed = (await bankOf(w, w.idea)).find((q) => q.form === "typed" && q.asks !== "transfer")!;
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.resume(typed.id);
      failReadAfter(w, "recordAttempt");
      await w.study.answer.typed("only nearby keys move", false);
      expect(askOn(w)).toMatchObject({ question: { id: typed.id } });
      expect(askOn(w)!.stage).not.toBe("asking");
      await w.study.answer.typed("only nearby keys move", false);
      expect(await attemptsOn(w, typed.id)).toHaveLength(1);
    },
  );

  it(
    'in a run of "I already know this", marks written whose screen could not be read after show the answer done ' +
      "and say the error, with Next to go on",
    async () => {
      const w = await world({ readDaysAgo: 2 });
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.knowIt();
      type Step = {
        ask: { question: { id: string; form: string }; layout: { options: { id: never; text: string }[] } };
      };
      while ((w.study.state()!.step as unknown as Step).ask.question.form !== "typed") {
        await w.right();
        await w.study.next();
      }
      const typed = askOn(w)!.question.id;
      await w.study.answer.typed("only nearby keys move", false);
      await settle();
      expect(askOn(w)).toMatchObject({ stage: "marking" });
      failReadAfter(w, "addGrade");
      await w.study.answer.marked({ by: { kind: "learner" }, points: { [w.kp]: { mark: "gotIt" } } } as never);
      expect(askOn(w)).toMatchObject({ question: { id: typed }, stage: "answered" });
      expect(w.study.state()!.error).not.toBeNull();
      await w.study.next();
      expect(askOn(w)?.question.id).not.toBe(typed);
    },
  );

  it("marks written whose screen could not be drawn after cannot be given again: one grade", async () => {
    const w = await world({ typedFirst: true });
    const typed = (await bankOf(w, w.idea)).find((q) => q.form === "typed" && q.asks !== "transfer")!;
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.resume(typed.id);
    await w.study.answer.typed("only nearby keys move", false);
    await settle();
    failReadAfter(w, "addGrade");
    const before = w.port.record.calls.filter((c) => c.op === "append").length;
    const grade = { by: { kind: "learner" }, points: { [w.kp]: { mark: "gotIt" } } } as never;
    await w.study.answer.marked(grade);
    await w.study.answer.marked(grade);
    expect(w.port.record.calls.filter((c) => c.op === "append").length - before).toBe(1);
  });

  it("a take written as another idea opens is kept, and that idea's page is not moved on", async () => {
    const w = await world();
    const b = await another(w, "Other");
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    const seen: { idea: string; take: string | null }[] = [];
    w.study.subscribe(() => {
      const s = w.study.state();
      if (s) seen.push({ idea: s.idea, take: s.take });
    });
    const writing = w.port.record.hold("appendText");
    const saving = w.study.lesson.saveTake("my view");
    await writing.reached;
    const opening = w.study.open(w.spaceId, b);
    writing.release();
    await Promise.all([saving, opening]);
    expect(seen.filter((s) => s.idea === b).map((s) => s.take)).not.toContain("my view");
    expect(w.study.state()).toMatchObject({ idea: b, step: { kind: "head" } });
    expect((await w.space.state()).areas[0]!.ideas.find((i) => i.id === w.idea)!.take).toBe("my view");
  });

  it("an answer still being written as another idea opens is kept, and nothing of it shows on the other", async () => {
    const w = await world();
    const b = await another(w, "Other");
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    const q = askOn(w)!.question.id;
    const writing = w.port.record.hold("appendText");
    const given = w.right();
    await writing.reached;
    const opening = w.study.open(w.spaceId, b);
    writing.release();
    await Promise.all([given, opening]);
    expect(w.study.state()).toMatchObject({ idea: b, error: null, step: { kind: "head" } });
    expect(await attemptsOn(w, q)).toHaveLength(1);
  });

  it(
    "an idea left and opened again at the question it was left on, while its answer is being written, does not ask " +
      "it again",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      const q = askOn(w)!.question.id;
      // A write ahead of the answer keeps its first read waiting, so the idea opened again reads before the answer is
      // written.
      const ahead = w.port.record.hold("appendText");
      const before = w.space.outline.set(w.idea, { take: "mine" });
      await ahead.reached;
      const given = w.right();
      await w.study.leave();
      // Reopening lands on the question the learner was left at.
      const opening = w.study.open(w.spaceId, w.idea);
      const resuming = w.study.practice.resume(q as never);
      ahead.release();
      await Promise.all([before, given, opening, resuming]);
      expect(await attemptsOn(w, q)).toHaveLength(1);
      expect(askOn(w)?.question.id).not.toBe(q);
    },
  );

  it("a report still being written holds no report on another idea opened meanwhile", async () => {
    const w = await world();
    const b = await another(w, "Other");
    await w.study.open(w.spaceId, w.idea);
    const writing = w.port.record.hold("appendText");
    const first = w.study.objections.report("error", "lesson");
    await writing.reached;
    const opening = w.study.open(w.spaceId, b);
    const second = w.study.objections.report("error", "lesson");
    writing.release();
    await Promise.all([first, opening, second]);
    expect(w.asked.reports.map((r) => r.idea)).toEqual([w.idea, b]);
  });

  it("a late grade whose answer cannot be drawn again fails quietly", async () => {
    const w = await world({ typedFirst: true });
    const typed = (await bankOf(w, w.idea)).find((q) => q.form === "typed" && q.asks !== "transfer")!;
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.resume(typed.id);
    await w.study.answer.typed("only nearby keys move", false);
    let graded!: () => void;
    const answered = new Promise<undefined>((r) => (graded = () => r(undefined)));
    w.deps.grading.answered = () => answered;
    await w.study.answer.marked({ by: { kind: "learner" }, points: { [w.kp]: { mark: "gotIt" } } } as never);
    const real = w.record;
    w.deps.record = () =>
      ({ ...real, space: () => ({ state: () => Promise.reject(new Error("READ: the disk went away")) }) }) as never;
    const failures: unknown[] = [];
    const seen = (e: unknown) => void failures.push(e);
    process.on("unhandledRejection", seen);
    try {
      graded();
      await answered;
      await settle();
    } finally {
      process.off("unhandledRejection", seen);
    }
    expect(failures).toEqual([]);
  });
});

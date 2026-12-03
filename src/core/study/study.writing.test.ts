/** The lesson read as it is written: the study session over a lesson job the test streams by hand. */
import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { DEFAULT_RULES } from "../learning/rules";
import type { LessonState } from "./lessons";
import { openRecord } from "../record/record";
import type { Step } from "./session";
import { createStudy } from "./study";
import { settle } from "../../../tests/support/settle";

const DAY = 86_400_000;
const MODEL = { provider: "openai", model: "m" } as const;
const CARDS = ["### One\nThe first card.", "### Two\nThe second card.", "### Three\nThe third card."];

async function world() {
  const port = fakePort({}, { now: 1_000 * DAY });
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "S" });
  const space = record.space(spaceId);
  const area = await space.outline.addArea({ title: "A" });
  const idea = await space.outline.addIdea(area, { title: "Ring", kind: "concept" });
  const kp = await space.outline.addKeyPoint(idea, "Only nearby keys move");
  let state: LessonState | null = null;
  const hold = { on: false, released: [] as (() => void)[] };
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((l) => l());
  const lessons = {
    lessonState: () => state,
    ensure: async () => {
      // As the real one: with `hold`, it settles only when the whole lesson is written.
      if (hold.on) await new Promise<void>((r) => hold.released.push(r));
      state ??= { phase: "writing", step: "lesson", preview: null, status: null, checking: false, error: null };
      tell();
    },
    regenerate: async () => undefined,
    answerReport: () => "rewrite",
    maintain: async () => undefined,
    prepare: async () => undefined,
    focus: () => undefined,
    subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
  };
  /** The model has written this much (cards begun), or ended its reply. */
  const stream = (opener: string, cards: string[], done = false) => {
    state = {
      phase: "writing",
      step: "lesson",
      preview: { openerKind: "problem", opener, cards, done },
      status: null,
      checking: false,
      error: null,
    };
    tell();
  };
  const tap = (n: number) => ({
    keyPoints: [kp],
    asks: "recall" as const,
    form: "tap" as const,
    shape: "choose" as const,
    taughtBy: { sentence: "t" },
    card: n,
    prompt: `q${n}`,
    options: [{ text: "right" }, { text: "wrong" }],
    key: [0],
  });
  const typed = {
    keyPoints: [kp],
    asks: "predict" as const,
    form: "typed" as const,
    taughtBy: { sentence: "t" },
    prompt: "Explain",
    reference: "r",
  };
  /** The lesson is kept (with these card texts) and the job says so. */
  /** `quiet`: return as soon as the job says so, before the study has settled the reading. */
  const keep = async (
    cards = CARDS,
    opener = "A leaf uses some light.",
    checks: number[] = cards.map((_, i) => i),
    quiet = false,
  ) => {
    state = { ...state!, step: "questions" };
    tell();
    await space.teaching.setTeaching(idea, {
      lesson: {
        opener: { kind: "problem", text: opener },
        cards: cards.map((text) => ({ text, keyPoints: [kp] })),
        by: MODEL,
      },
      criteria: [
        {
          keyPoint: kp,
          mustHaves: ["m"],
          wrongs: [],
          targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
        },
      ],
      checklist: [],
      questions: [{ questions: [...checks.map((i) => tap(i)), tap(7), tap(8), tap(9), typed], by: MODEL }],
    });
    state = { phase: "ready", step: null, preview: null, status: null, checking: false, error: null };
    tell();
    if (!quiet) await settled();
  };
  /** A first lesson is kept with its cards' quick checks alone, and the job says its first bank is being written. */
  const keepFirst = async (cards = CARDS, opener = "A leaf uses some light.") => {
    await space.teaching.setTeaching(idea, {
      lesson: {
        opener: { kind: "problem", text: opener },
        cards: cards.map((text) => ({ text, keyPoints: [kp] })),
        by: MODEL,
      },
      criteria: [
        {
          keyPoint: kp,
          mustHaves: ["m"],
          wrongs: [],
          targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
        },
      ],
      checklist: [],
      questions: [{ questions: cards.map((_, i) => tap(i)), by: MODEL }],
    });
    state = { phase: "ready", step: "questions", preview: null, status: null, checking: false, error: null };
    tell();
    await settled();
  };
  /** The first bank is added, and the job is over. */
  const bankIn = async () => {
    const kept = (await space.teaching.lesson(idea))!;
    await space.teaching.addQuestions(
      [tap(7), tap(8), tap(9), typed],
      { lesson: kept.id, cards: kept.cards.map((c) => c.card) },
      MODEL,
    );
    state = { phase: "ready", step: null, preview: null, status: null, checking: false, error: null };
    tell();
    await settled();
  };
  /** The job ends with nothing kept (the idea was split, or the work stopped). */
  const gone = () => {
    state = null;
    tell();
  };
  const fail = () => {
    state = {
      phase: "failed",
      step: null,
      preview: null,
      status: null,
      checking: false,
      error: { code: "INVALID", message: "The model wrote an empty card." },
    };
    tell();
  };
  const reads = { show: () => null, hide: () => undefined, recent: () => null };
  const deps = {
    record: () => record,
    rules: () => DEFAULT_RULES,
    now: () => port.time.now,
    random: port.random,
    device: port.device,
    lessons,
    splits: { propose: async () => undefined, busy: () => false },
    grading: { answered: async () => undefined, flush: async () => undefined, subscribe: () => () => undefined },
    reads,
    noteStarted: () => undefined,
    changed: async () => undefined,
  };
  const study = createStudy(deps as never);
  const step = (): Step => study.state()!.step;
  const settled = settle;
  /** Next, as the learner presses it: a check on screen is answered first (Next is for once it is). */
  const next = async () => {
    const st = study.state()!.step;
    if ("ask" in st && st.ask && st.ask.form === "tap" && st.ask.stage === "asking" && "options" in st.ask.layout)
      await study.answer.tap([st.ask.layout.options[0]!.id], false);
    await study.next();
  };
  const cardReads = async () => (await space.state()).areas[0]!.ideas[0]!.cardReads.map((r) => r.card);
  const lesson = async () => (await space.teaching.lesson(idea))!;
  /** Holds the record's write that the lesson was opened (a settling's first write) until `release`. */
  const holdOpened = () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let reached!: () => void;
    const at = new Promise<void>((r) => (reached = r));
    const append = port.record.appendText.bind(port.record);
    port.record.appendText = async (path, text) => {
      if (text.includes('"kind":"open"')) {
        reached();
        await gate;
      }
      return append(path, text);
    };
    return { reached: at, release };
  };
  return {
    hold,
    holdOpened,
    study,
    next,
    step,
    stream,
    keep,
    keepFirst,
    bankIn,
    fail,
    gone,
    settled,
    cardReads,
    lesson,
    spaceId,
    idea,
    space,
  };
}

describe("reading the lesson as it is written", () => {
  it(
    "shows the opener as it comes, each card once whole, " + "and waits in place at the end of what is written",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      expect(w.step()).toMatchObject({ kind: "writing", waiting: { for: "opener" } });
      w.stream("A leaf uses", []);
      expect(w.step()).toMatchObject({ kind: "opener", draft: true, opener: { text: "A leaf uses" } });
      w.stream("A leaf uses some light.", [CARDS[0]!]);
      expect(w.step()).toMatchObject({ kind: "opener", opener: { text: "A leaf uses some light." } });
      await w.study.lesson.startCards();
      // Card one has begun but is not whole: the learner waits for it, in place.
      expect(w.step()).toMatchObject({ kind: "writing", waiting: { for: "card", index: 0 } });
      w.stream("A leaf uses some light.", [CARDS[0]!, "### Tw"]);
      expect(w.step()).toMatchObject({
        kind: "card",
        draft: true,
        index: 0,
        text: CARDS[0],
        about: true,
        ask: null,
        id: null,
      });
      expect(w.study.state()!.writing).toMatchObject({ cards: 1, done: false });
      // Card two arriving does not move the learner.
      w.stream("A leaf uses some light.", [CARDS[0]!, CARDS[1]!, "###"]);
      expect(w.step()).toMatchObject({ kind: "card", index: 0 });
    },
  );

  it("Next is not held while Continue waits for the whole lesson to be written", async () => {
    const w = await world();
    w.hold.on = true;
    await w.study.open(w.spaceId, w.idea);
    const started = w.study.lesson.continue();
    await w.settled();
    w.stream("A leaf uses some light.", [CARDS[0]!, CARDS[1]!, "###"]);
    await w.study.lesson.startCards();
    expect(w.step()).toMatchObject({ kind: "card", draft: true, index: 0 });
    await w.next();
    expect(w.step()).toMatchObject({ kind: "card", index: 1 });
    // Back to the head and Continue again while it is still written: another start, not ignored (a start only holds
    // until it waits).
    const again = w.study.lesson.continue();
    await w.settled();
    expect(w.hold.released).toHaveLength(2);
    w.hold.released.forEach((r) => r());
    await Promise.all([started, again]);
  });

  it(
    "keeps the card on screen when the lesson is kept, counts only what was read, and asks the owed checks at the " +
      "next Next",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      w.stream("A leaf uses some light.", CARDS, true);
      await w.study.lesson.startCards();
      await w.next();
      expect(w.step()).toMatchObject({ kind: "card", index: 1, draft: true, about: false, of: 3 });
      await w.keep();
      const lesson = await w.lesson();
      // No jump: the same card, now the kept one, with no check pulled in under the learner.
      expect(w.step()).toMatchObject({
        kind: "card",
        index: 1,
        draft: false,
        id: lesson.cards[1]!.card,
        ask: null,
        owed: null,
      });
      expect(w.study.state()!.notice).toBeNull();
      expect(w.study.state()!.writing).toBeNull();
      expect(await w.cardReads()).toEqual([lesson.cards[0]!.card, lesson.cards[1]!.card]);
      // Next: the checks of the cards read without one, each with its card folded away, then card three.
      await w.next();
      expect(w.step()).toMatchObject({ kind: "card", index: 0, owed: "folded" });
      expect((w.step() as { ask: unknown }).ask).not.toBeNull();
      await w.next();
      expect(w.step()).toMatchObject({ kind: "card", index: 1, owed: "folded" });
      await w.next();
      expect(w.step()).toMatchObject({ kind: "card", index: 2, owed: null });
      expect((w.step() as { ask: unknown }).ask).not.toBeNull();
      // Showing an owed card again does not move where the lesson was left.
      expect(await w.cardReads()).toEqual([lesson.cards[0]!.card, lesson.cards[1]!.card, lesson.cards[2]!.card]);
    },
  );

  it(
    "a lesson set out again since it was read: one plain " + "line, and the cards read in other words do not count",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      w.stream("A leaf uses some light.", CARDS, true);
      await w.study.lesson.startCards();
      await w.next();
      const redone = [CARDS[0]!, "### Two\nThe second card,\n\nset out again.", CARDS[2]!];
      await w.keep(redone);
      const lesson = await w.lesson();
      expect(w.study.state()!.notice?.kind).toBe("setOutAgain");
      expect(w.step()).toMatchObject({ kind: "card", index: 1, text: redone[1] });
      // Card one was read in these words; card two is the kept one, now on screen, so it counts from now.
      expect(await w.cardReads()).toEqual([lesson.cards[0]!.card, lesson.cards[1]!.card]);
      // Its kept words are on screen now: its check comes back folded, as card one's does.
      await w.next();
      expect(w.step()).toMatchObject({ kind: "card", index: 0, owed: "folded" });
      await w.next();
      expect(w.step()).toMatchObject({ kind: "card", index: 1, owed: "folded" });
    },
  );

  it("after the last card waits for the questions, then goes on to the checks owed without a press", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    w.stream("A leaf uses some light.", CARDS, true);
    await w.study.lesson.startCards();
    await w.next();
    await w.next();
    await w.next();
    expect(w.step()).toMatchObject({ kind: "writing", waiting: { for: "questions" } });
    expect(w.study.state()!.writing).toMatchObject({ done: true, cards: 3 });
    await w.keep();
    expect(w.step()).toMatchObject({ kind: "card", index: 0, owed: "folded" });
    await w.next();
    await w.next();
    await w.next();
    expect(w.step().kind).toBe("explain");
  });

  it("leaving and coming back while it is written goes on at the same card, and Continue says so", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    w.stream("A leaf uses some light.", [CARDS[0]!, CARDS[1]!, "###"]);
    await w.study.lesson.startCards();
    await w.next();
    expect(w.step()).toMatchObject({ kind: "card", index: 1 });
    await w.study.leave();
    await w.study.open(w.spaceId, w.idea);
    expect(w.study.state()!.head?.action).toBe("continue");
    await w.study.lesson.continue();
    expect(w.step()).toMatchObject({ kind: "card", index: 1, draft: true });
  });

  it(
    "written while the learner was away: coming back settles the reading and opens the card they were on, with its " +
      "check",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      w.stream("A leaf uses some light.", CARDS, true);
      await w.study.lesson.startCards();
      await w.next();
      await w.study.leave();
      await w.keep();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      const lesson = await w.lesson();
      expect(w.step()).toMatchObject({ kind: "card", index: 1, draft: false, owed: null });
      expect((w.step() as { ask: unknown }).ask).not.toBeNull();
      expect(await w.cardReads()).toEqual([lesson.cards[0]!.card, lesson.cards[1]!.card]);
      await w.next();
      expect(w.step()).toMatchObject({ kind: "card", index: 0, owed: "folded" });
    },
  );

  it("a guess given while it is written is kept with the lesson once it is kept", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    w.stream("Suppose a leaf.", []);
    w.study.lesson.guess("Some of it.");
    expect(w.study.state()!.guess).toBe("Some of it.");
    await w.keep(CARDS, "Suppose a leaf.");
    expect(w.step()).toMatchObject({ kind: "opener", draft: false });
    expect(w.study.state()!.guess).toBe("Some of it.");
  });

  it("a lesson that could not be written keeps what was read on screen", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    w.stream("A leaf uses some light.", [CARDS[0]!, "###"]);
    await w.study.lesson.startCards();
    w.fail();
    expect(w.step()).toMatchObject({ kind: "writing", read: ["A leaf uses some light.", CARDS[0]] });
    expect(w.study.state()!.lesson?.phase).toBe("failed");
  });

  it(
    "a lesson kept with more cards than were read never " + "skips one: the learner goes on at the first card not read",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      w.stream("A leaf uses some light.", CARDS, true);
      await w.study.lesson.startCards();
      for (let i = 0; i < 3; i++) await w.next();
      expect(w.step()).toMatchObject({ kind: "writing", waiting: { for: "questions" } });
      const four = [CARDS[0]!, CARDS[1]!, CARDS[2]!, "### Four\nThe fourth card."];
      await w.keep(four);
      expect(w.step()).toMatchObject({ kind: "card", index: 3, owed: null, of: 4, then: "check" });
      // Then the checks of the three read as it was written, then the end.
      for (const i of [0, 1, 2]) {
        await w.next();
        expect(w.step()).toMatchObject({ kind: "card", index: i, owed: "folded" });
      }
      expect(w.step()).toMatchObject({ then: "end" });
      await w.next();
      expect(w.step().kind).toBe("explain");
    },
  );

  it("a card read in other words comes back open even when it has no check, so the kept words are read", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    w.stream("A leaf uses some light.", CARDS, true);
    await w.study.lesson.startCards();
    await w.next();
    await w.next();
    const changed = [CARDS[0]!, "### Two\nThe second card, said again.", CARDS[2]!];
    await w.keep(changed, "A leaf uses some light.", [0, 2]);
    const lesson = await w.lesson();
    expect(w.step()).toMatchObject({ kind: "card", index: 2, then: "check" });
    await w.next();
    expect(w.step()).toMatchObject({ kind: "card", index: 0, owed: "folded" });
    await w.next();
    expect(w.step()).toMatchObject({ kind: "card", index: 1, owed: "open", ask: null, text: changed[1] });
    // Shown in its kept words, it counts as read now.
    expect(await w.cardReads()).toContain(lesson.cards[1]!.card);
  });

  it("checks still owed are asked after leaving and coming back", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    w.stream("A leaf uses some light.", CARDS, true);
    await w.study.lesson.startCards();
    await w.next();
    await w.keep();
    await w.study.leave();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    expect(w.step()).toMatchObject({ kind: "card", index: 1, then: "check" });
    await w.next();
    expect(w.step()).toMatchObject({ kind: "card", index: 0, owed: "folded" });
  });

  it("an opening still being written cannot be answered or passed", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    w.stream("Suppose a le", []);
    expect(w.step()).toMatchObject({ kind: "opener", whole: false });
    w.study.lesson.guess("Some of it.");
    await w.study.lesson.submitGuess();
    await w.study.lesson.startCards();
    expect(w.step()).toMatchObject({ kind: "opener", whole: false });
    w.stream("Suppose a leaf.", ["### O"]);
    expect(w.step()).toMatchObject({ kind: "opener", whole: true });
    // Sent, the guess goes straight on to the first card (here still being written: the wait for it), and stays held.
    await w.study.lesson.submitGuess();
    expect(w.step()).toMatchObject({ kind: "writing", waiting: { for: "card", index: 0 } });
    expect(w.study.state()!.guess).toBe("Some of it.");
  });

  it(
    "Next pressed on a card once the lesson is kept, before the reading is settled, is not lost, and does not walk " +
      "into a wait for a card that is not coming",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      w.stream("A leaf uses some light.", CARDS, true);
      await w.study.lesson.startCards();
      await w.keep(CARDS, "A leaf uses some light.", [0, 1, 2], true);
      await w.next();
      expect(w.step().kind).not.toBe("writing");
      await w.settled();
      expect(w.step()).toMatchObject({ kind: "card", index: 1, draft: false });
    },
  );

  it(
    "Next pressed on a card while the reading is settled against the kept lesson waits for it, and is taken on the " +
      "card it settles at",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      w.stream("A leaf uses some light.", CARDS, true);
      await w.study.lesson.startCards();
      expect(w.step()).toMatchObject({ kind: "card", index: 0, draft: true });
      // The settling is held at its first write: the reading as written is let go of, the kept lesson not yet on
      // screen.
      const held = w.holdOpened();
      await w.keep(CARDS, "A leaf uses some light.", [0, 1, 2], true);
      await held.reached;
      expect(w.step()).toMatchObject({ kind: "card", index: 0, draft: true });
      const pressed = w.next();
      held.release();
      await pressed;
      await w.settled();
      // Settled on the card read, its check owed: the press brings that check, as it would once the kept lesson is
      // shown.
      expect(w.step()).toMatchObject({ kind: "card", index: 0, owed: "folded", draft: false });
    },
  );

  it(
    "the opening passed once the lesson is kept, before the reading is settled, is not lost: the learner lands on " +
      "the first card",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      w.stream("A leaf uses some light.", CARDS, true);
      expect(w.step()).toMatchObject({ kind: "opener", whole: true });
      // Pressed the moment the job says the lesson is kept, before the reading is settled against it.
      await w.keep(CARDS, "A leaf uses some light.", [0, 1, 2], true);
      await w.study.lesson.startCards();
      await w.settled();
      expect(w.step()).toMatchObject({ kind: "card", index: 0, draft: false });
    },
  );

  it(
    "an idea split while its lesson was being read: its reading is dropped, and the page goes back to the head, so " +
      "a sitting moves on",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      w.stream("A leaf uses some light.", [CARDS[0]!, "###"]);
      await w.study.lesson.startCards();
      const kp = (await w.space.state()).areas[0]!.ideas[0]!.keyPoints[0]!.id;
      const kp2 = await w.space.outline.addKeyPoint(w.idea, "Another point");
      await w.space.outline.reshape.splitIdea(w.idea, [
        { title: "A", kind: "fact", afterThis: "a", keyPoints: [kp] },
        { title: "B", kind: "fact", afterThis: "b", keyPoints: [kp2] },
      ]);
      w.gone();
      await w.settled();
      expect(w.step()).toMatchObject({ kind: "head" });
      expect(w.study.state()!.error).toBeNull();
    },
  );
});

describe("a first lesson kept before its bank", () => {
  it(
    "asks its quick checks while the bank is written; " + "Explain it waits for the bank, and comes when it does",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      w.stream("A leaf uses some light.", CARDS, true);
      await w.study.lesson.startCards();
      for (let i = 0; i < 3; i++) await w.next();
      await w.keepFirst();
      // The checks owed by the cards read are asked now, with the bank still being written.
      expect(w.step()).toMatchObject({ kind: "card", index: 0, owed: "folded" });
      expect((w.step() as { ask: unknown }).ask).not.toBeNull();
      for (let i = 0; i < 3; i++) await w.next();
      // Explain it asks the whole-idea question the bank brings: the learner waits for it, in place.
      expect(w.step()).toMatchObject({ kind: "writing", waiting: { for: "questions" } });
      expect(w.study.state()!.lesson).toMatchObject({ phase: "ready", step: "questions" });
      await w.bankIn();
      expect(w.step().kind).toBe("explain");
    },
  );

  it(
    "the line above the lesson says it is complete and its questions are coming until the bank is in, and goes " +
      "then",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      w.stream("A leaf uses some light.", CARDS, true);
      await w.study.lesson.startCards();
      await w.keepFirst();
      expect(w.step()).toMatchObject({ kind: "card", draft: false });
      expect(w.study.state()!.writing).toEqual({ cards: 3, of: 3, done: true });
      // Back on the head and in again, the kept lesson is read from the record: the line still says so.
      await w.study.toHead();
      await w.study.lesson.continue();
      expect(w.study.state()!.writing).toMatchObject({ done: true });
      await w.bankIn();
      expect(w.study.state()!.writing).toBeNull();
    },
  );

  it("the head offers Practice and I already know this only once the first bank is in", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    w.stream("A leaf uses some light.", CARDS, true);
    await w.study.lesson.startCards();
    await w.keepFirst();
    await w.study.toHead();
    expect(w.study.state()!.head).toMatchObject({ alsoPractice: false, knowIt: false });
    await w.bankIn();
    expect(w.study.state()!.head).toMatchObject({ knowIt: true });
  });

  it("a lesson with only its quick checks in the record, and no job writing its bank, offers no Practice", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    w.stream("A leaf uses some light.", CARDS, true);
    await w.study.lesson.startCards();
    await w.keepFirst();
    // The job is gone (a restart, a failed bank, the lesson written on another device): the record alone says.
    w.gone();
    await w.settled();
    await w.study.toHead();
    expect(w.study.state()!.head).toMatchObject({ alsoPractice: false, knowIt: false });
    await w.bankIn();
    await w.study.toHead();
    expect(w.study.state()!.head).toMatchObject({ knowIt: true });
  });
});

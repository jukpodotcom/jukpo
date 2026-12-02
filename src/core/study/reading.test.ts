/** Where a press takes the learner in a lesson, with no record: the invariants reading.ts promises. */
import { describe, expect, it } from "vitest";
import type { CardId, IdeaId, KeyPointId } from "../ids";
import type { LessonId, LessonRead } from "../types";
import type { LessonState } from "./lessons";
import { createReading, type At, type Begin, type OnScreen } from "./reading";

const IDEA = "i1" as IdeaId;
const TEXTS = ["One.", "Two.", "Three."];

/** A lesson that opens with a problem (a step of its own), unless `kind` says otherwise. */
const writing = (opener: string, cards: string[], done = false, kind: "problem" | "hook" = "problem"): LessonState => ({
  phase: "writing",
  step: "lesson",
  preview: { openerKind: kind, opener, cards, done },
  status: null,
  checking: false,
  error: null,
});
const READY: LessonState = { phase: "ready", step: null, preview: null, status: null, checking: false, error: null };
const FAILED: LessonState = {
  phase: "failed",
  step: null,
  preview: null,
  status: null,
  checking: false,
  error: { code: "INVALID", message: "x" },
};

const kept = (cards = TEXTS, file = "f1", kind: "problem" | "hook" = "problem"): LessonRead => ({
  id: file as LessonId,
  markdown: "",
  opener: { kind, text: "Open." },
  stale: false,
  syncing: false,
  cards: cards.map((text, i) => ({ card: `c${i}` as CardId, text, keyPoints: [`k${i}` as KeyPointId] })),
});

const begin = (over: Partial<Begin> = {}): Begin => ({
  kept: null,
  job: null,
  progress: null,
  kind: "concept",
  points: 3,
  ready: false,
  ...over,
});
const at = (step: OnScreen, over: Partial<At> = {}): At => ({ step, kept: null, job: null, guess: "", ...over });
const draftCard = (index: number, of = 3): OnScreen => ({ kind: "card", index, of, draft: true, owed: null });
const keptCard = (index: number, owed: "folded" | "open" | null = null, of = 3): OnScreen => ({
  kind: "card",
  index,
  of,
  draft: false,
  owed,
});

/** A reading begun and walked to `card` (0-based) of a lesson streamed whole. */
function readTo(card: number, cards = TEXTS) {
  const r = createReading();
  const job = writing("Open.", cards, true);
  r.begin(IDEA, begin({ job }));
  for (let i = 0; i <= card; i++)
    r.next(IDEA, at(i === 0 ? { kind: "opener", whole: true, draft: true } : draftCard(i - 1), { job }));
  return r;
}

describe("reading a lesson as it is written", () => {
  it("Next never passes what is written: it stops at a wait for the card, and news draws the card in place", () => {
    const r = createReading();
    expect(r.begin(IDEA, begin())).toMatchObject({
      to: "write",
      show: { to: "draft", step: { kind: "writing", waiting: { for: "opener" } } },
    });
    const half = writing("Open.", ["One."]);
    expect(r.next(IDEA, at({ kind: "opener", whole: true, draft: true }, { job: half }))).toMatchObject({
      step: { kind: "writing", waiting: { for: "card", index: 0 } },
    });
    expect(r.next(IDEA, at({ kind: "writing" }, { job: half }))).toEqual({ to: "stay" });
    expect(r.moved(IDEA, at({ kind: "writing" }, { job: writing("Open.", ["One.", "Tw"]) }))).toMatchObject({
      to: "draft",
      step: { kind: "card", index: 0, text: "One.", then: "card" },
    });
  });

  it(
    "a hook is the top of the first card: shown alone while the card is to come, Next waits for it, then the card " +
      "under it",
    () => {
      const r = createReading();
      const hookBegin = begin({ kind: "fact" });
      expect(r.begin(IDEA, hookBegin)).toMatchObject({
        to: "write",
        show: { to: "draft", step: { kind: "writing", waiting: { for: "opener" } } },
      });
      const opening = writing("Open.", ["On"], false, "hook");
      const shown = r.moved(IDEA, at({ kind: "writing" }, { job: opening }));
      expect(shown).toMatchObject({
        to: "draft",
        step: { kind: "card", index: 0, text: "", coming: true, opener: { kind: "hook", text: "Open." } },
      });
      expect(r.next(IDEA, at({ ...draftCard(0), coming: true } as OnScreen, { job: opening }))).toEqual({ to: "stay" });
      expect(r.midway(IDEA)).toBe(false);
      const whole = writing("Open.", ["One.", "Tw"], false, "hook");
      expect(r.moved(IDEA, at({ ...draftCard(0), coming: true } as OnScreen, { job: whole }))).toMatchObject({
        step: { kind: "card", index: 0, text: "One.", coming: false, opener: { kind: "hook" } },
      });
      expect(r.midway(IDEA)).toBe(true);
      // Kept with the same opener: nothing was set out again.
      const s = r.settle(IDEA, draftCard(0), kept(["One.", "Two.", "Three."], "f1", "hook"))!;
      expect(s.changed).toBe(false);
    },
  );

  it("the head says Continue once the reading is past the opener, and a failed writing starts it again", () => {
    const r = createReading();
    r.begin(IDEA, begin());
    expect(r.midway(IDEA)).toBe(false);
    r.next(IDEA, at({ kind: "opener", whole: true, draft: true }, { job: writing("Open.", ["One."]) }));
    expect(r.midway(IDEA)).toBe(true);
    r.begin(IDEA, begin({ job: writing("Open.", ["One."]) }));
    expect(r.midway(IDEA)).toBe(true);
    r.begin(IDEA, begin({ job: FAILED }));
    expect(r.midway(IDEA)).toBe(false);
  });

  it("holds a guess only while there is a reading to hold it for", () => {
    const r = createReading();
    expect(r.guess(IDEA, "g")).toBe(false);
    r.begin(IDEA, begin());
    expect(r.guess(IDEA, "g")).toBe(true);
    expect(r.settle(IDEA, { kind: "writing" }, kept())?.guess).toBe("g");
  });

  it(
    "news of the writing: settles a reading on screen once kept, says when the writing is gone, and otherwise only " +
      "redraws the line",
    () => {
      const r = createReading();
      expect(r.moved(IDEA, at(draftCard(0), { job: READY }))).toEqual({ to: "news", job: READY, progress: null });
      r.begin(IDEA, begin());
      expect(r.moved(IDEA, at(draftCard(0), { job: READY }))).toEqual({ to: "settle" });
      expect(r.moved(IDEA, at(draftCard(0), { job: null }))).toEqual({ to: "gone" });
      expect(r.moved(IDEA, at({ kind: "head" }, { job: writing("Open.", ["One.", "Tw"]) }))).toMatchObject({
        to: "news",
        progress: { cards: 1, done: false },
      });
    },
  );
});

describe("settling the reading against the lesson kept", () => {
  it(
    "keeps the learner on the card they read, counts those before it, and owes their checks in order before going " +
      "on",
    () => {
      const r = readTo(1);
      const s = r.settle(IDEA, draftCard(1), kept())!;
      expect(r.settle(IDEA, draftCard(1), kept())).toBeNull();
      expect(s.read).toEqual([0]);
      expect(s.changed).toBe(false);
      // On screen: the same card, its check owed rather than pulled in under the learner.
      expect(s.owe(() => true)).toMatchObject({
        to: "card",
        index: 1,
        owed: null,
        then: "check",
        read: true,
        check: false,
      });
      const lesson = kept();
      expect(r.next(IDEA, at(keptCard(1), { kept: lesson }))).toMatchObject({
        to: "card",
        index: 0,
        owed: "folded",
        then: "check",
        read: false,
        check: true,
      });
      expect(r.next(IDEA, at(keptCard(0, "folded"), { kept: lesson }))).toMatchObject({
        to: "card",
        index: 1,
        owed: "folded",
        then: "card",
        read: false,
        check: true,
      });
      expect(r.next(IDEA, at(keptCard(1, "folded"), { kept: lesson }))).toMatchObject({
        to: "card",
        index: 2,
        owed: null,
        read: true,
      });
    },
  );

  it(
    "a card read in other words comes back open, check or " +
      "not; one read as kept without a check does not come back",
    () => {
      const r = readTo(2);
      const s = r.settle(IDEA, draftCard(2), kept(["One.", "Two, said again.", "Three."]))!;
      expect(s.changed).toBe(true);
      expect(s.read).toEqual([0]);
      s.owe(() => false);
      const lesson = kept(["One.", "Two, said again.", "Three."]);
      expect(r.next(IDEA, at(keptCard(2), { kept: lesson }))).toMatchObject({
        to: "card",
        index: 1,
        owed: "open",
        read: true,
      });
      expect(r.next(IDEA, at(keptCard(1, "open"), { kept: lesson }))).toMatchObject({ to: "explain" });
    },
  );

  it("owed checks belong to the lesson file they were worked out against", () => {
    const r = readTo(1);
    r.settle(IDEA, draftCard(1), kept())!.owe(() => true);
    expect(r.next(IDEA, at(keptCard(1), { kept: kept(TEXTS, "f2") }))).toMatchObject({
      to: "card",
      index: 2,
      owed: null,
    });
  });

  it("an idea that is gone takes its owed checks with it", () => {
    const r = readTo(1);
    r.settle(IDEA, draftCard(1), kept())!.owe(() => true);
    r.drop(IDEA);
    expect(r.next(IDEA, at(keptCard(1), { kept: kept() }))).toMatchObject({ to: "card", index: 2, owed: null });
  });
});

describe("settling, at each place the learner can be", () => {
  it("a lesson kept while its reading was away is settled first, not opened afresh", () => {
    const r = readTo(0);
    const lesson = kept();
    expect(r.begin(IDEA, begin({ kept: lesson }))).toEqual({ to: "settle", kept: lesson });
  });

  it("on the opener, the learner stays at the kept lesson's opener", () => {
    const r = createReading();
    r.begin(IDEA, begin({ job: writing("Open.", []) }));
    r.moved(IDEA, at({ kind: "writing" }, { job: writing("Open.", []) }));
    const lesson = kept();
    expect(r.settle(IDEA, { kind: "opener", whole: true, draft: true }, lesson)!.owe(() => true)).toEqual({
      to: "opener",
      kept: lesson,
    });
  });

  it("past the last card: the owed checks first, then Explain it", () => {
    const r = readTo(2);
    const job = writing("Open.", TEXTS, true);
    r.guess(IDEA, "my guess");
    expect(r.next(IDEA, at(draftCard(2), { job }))).toMatchObject({
      to: "draft",
      step: { kind: "writing", waiting: { for: "questions" } },
    });
    const lesson = kept();
    const s = r.settle(IDEA, { kind: "writing" }, lesson)!;
    expect(s.read).toEqual([0, 1, 2]);
    expect(s.owe((i) => i !== 1)).toMatchObject({ to: "card", index: 0, owed: "folded", then: "check" });
    expect(r.next(IDEA, at(keptCard(0, "folded"), { kept: lesson, guess: "my guess" }))).toMatchObject({
      to: "card",
      index: 2,
      owed: "folded",
      then: "end",
    });
    expect(r.next(IDEA, at(keptCard(2, "folded"), { kept: lesson, guess: "my guess" }))).toEqual({ to: "explain" });
    const none = readTo(2);
    none.next(IDEA, at(draftCard(2), { job }));
    expect(none.settle(IDEA, { kind: "writing" }, lesson)!.owe(() => false)).toEqual({ to: "explain" });
  });

  it(
    "Next on a card once the lesson is kept, before the news of it is in, is not lost: the reading settles at the " +
      "card after, and a second press passes no card unseen",
    () => {
      const r = readTo(1);
      expect(r.next(IDEA, at(draftCard(1), { job: READY }))).toEqual({ to: "stay" });
      expect(r.next(IDEA, at(draftCard(1), { job: READY }))).toEqual({ to: "stay" });
      const s = r.settle(IDEA, draftCard(1), kept())!;
      expect(s.read).toEqual([0, 1]);
      expect(s.owe(() => false)).toMatchObject({ to: "card", index: 2, owed: null, read: true, check: true });
    },
  );
});

describe("the kept lesson", () => {
  it("goes on at the first card when the card it was left at is no longer in it", () => {
    const lesson = kept();
    expect(
      createReading().begin(IDEA, begin({ kept: lesson, progress: { lesson: lesson.id, card: "gone" as CardId } })),
    ).toMatchObject({ to: "card", index: 0 });
  });

  it("Next on a card with no lesson kept goes nowhere", () => {
    expect(createReading().next(IDEA, at(keptCard(0)))).toEqual({ to: "stay" });
  });

  it("goes on at the card it was left at, or opens at its opener when it was not begun", () => {
    const r = createReading();
    const lesson = kept();
    expect(r.begin(IDEA, begin({ kept: lesson }))).toEqual({ to: "opener", kept: lesson });
    expect(
      r.begin(IDEA, begin({ kept: lesson, progress: { lesson: "old" as LessonId, card: "c2" as CardId } })),
    ).toEqual({ to: "opener", kept: lesson });
    expect(r.begin(IDEA, begin({ kept: lesson, progress: { lesson: lesson.id, card: "c2" as CardId } }))).toMatchObject(
      { to: "card", index: 2, then: "end", read: true },
    );
  });

  it("after the last card: Explain it, a first guess given or not", () => {
    const r = createReading();
    const lesson = kept();
    expect(r.next(IDEA, at(keptCard(2), { kept: lesson, guess: "my guess" }))).toEqual({ to: "explain" });
    expect(r.next(IDEA, at(keptCard(2), { kept: lesson, guess: " " }))).toEqual({ to: "explain" });
  });

  it("a hook asks nothing: the kept lesson opens at its first card, which it tops", () => {
    const lesson = kept(TEXTS, "f1", "hook");
    expect(createReading().begin(IDEA, begin({ kept: lesson }))).toMatchObject({
      to: "card",
      index: 0,
      check: true,
      read: true,
    });
  });

  it(
    "an opening still being written cannot be passed, and " + "a missed key point opens at the card that teaches it",
    () => {
      const r = createReading();
      expect(r.start(IDEA, at({ kind: "opener", whole: false, draft: true }))).toEqual({ to: "stay" });
      expect(r.teaching(IDEA, kept(), "k1" as KeyPointId)).toMatchObject({ to: "card", index: 1 });
      expect(r.teaching(IDEA, kept(), "k9" as KeyPointId)).toMatchObject({ to: "card", index: 0 });
    },
  );
});

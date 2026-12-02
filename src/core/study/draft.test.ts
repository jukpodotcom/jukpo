import { describe, expect, it } from "vitest";
import { aboutCards } from "../teaching";
import { forward, readable, readSoFar, seen, settle, showing, startDraft, type Draft } from "./draft";
import type { LessonState } from "./lessons";

const writing = (
  opener: string,
  cards: string[],
  more: { step?: LessonState["step"]; done?: boolean } = {},
): LessonState => ({
  phase: "writing",
  step: more.step ?? "lesson",
  preview: { openerKind: "hook", opener, cards, done: more.done ?? false },
  status: null,
  checking: false,
  error: null,
});

/** Reads on from the opener through `n` cards of `r`, as a learner pressing Next would. */
const readOn = (draft: Draft, state: LessonState, n: number): Draft => {
  const r = readable(state, "hook", 3);
  let d = seen(draft, showing(draft, r));
  for (let i = 0; i < n; i++) {
    d = forward(d, r);
    d = seen(d, showing(d, r));
  }
  return d;
};

describe("what may be read while the lesson is written", () => {
  it("shows the opener as it streams, but a card only once the next has begun or the reply has ended", () => {
    expect(readable(writing("A leaf in", []), "hook", 3)).toMatchObject({
      opener: { kind: "hook", text: "A leaf in" },
      cards: [],
    });
    expect(readable(writing("A leaf.", ["Card one", "Card tw"]), "hook", 3).cards).toEqual(["Card one"]);
    expect(readable(writing("A leaf.", ["Card one", "Card two"], { step: "questions" }), "hook", 3)).toMatchObject({
      cards: ["Card one", "Card two"],
      done: true,
      of: 2,
    });
    expect(readable(writing("A leaf.", ["Card one", "Card two"], { done: true }), "hook", 3).done).toBe(true);
  });

  it("guesses about one card per key point until the count is known, never fewer than are coming", () => {
    expect(aboutCards(1)).toBe(2);
    expect(aboutCards(9)).toBe(6);
    expect(readable(writing("o", ["1", "2", "3", "4"]), "hook", 2).of).toBe(4);
  });

  it("takes the opener's kind from the idea until the reply says it", () => {
    const state = {
      ...writing("Suppose", []),
      preview: { openerKind: null, opener: "Suppose", cards: [], done: false },
    };
    expect(readable(state, "problem", 3).opener?.kind).toBe("problem");
  });

  it(
    "stops at the end of what is written with a wait for " +
      "that card, and past the last card waits for the questions",
    () => {
      const state = writing("o", ["one", "two"]);
      const r = readable(state, "hook", 3);
      let d = forward(startDraft(), r);
      expect(showing(d, r)).toEqual({ kind: "card", index: 0, text: "one" });
      d = forward(d, r);
      expect(showing(d, r)).toEqual({ kind: "waiting", waiting: { for: "card", index: 1 } });
      const ended = readable(writing("o", ["one", "two"], { done: true }), "hook", 3);
      expect(showing(d, ended)).toEqual({ kind: "card", index: 1, text: "two" });
      expect(showing(forward(d, ended), ended)).toEqual({ kind: "waiting", waiting: { for: "questions" } });
    },
  );

  it("waits for the opener before anything is written", () => {
    expect(showing(startDraft(), readable(null, "hook", 3))).toEqual({ kind: "waiting", waiting: { for: "opener" } });
  });
});

describe("what the reading counts for once the lesson is kept", () => {
  it("counts a card read only when the kept card has the same words, however spaced", () => {
    const d = readOn(startDraft(), writing("Open.", ["One  is\nhere.", "Two."], { done: true }), 2);
    const s = settle(d, { opener: "Open.", cards: ["One is here.", "Two, said again."] });
    expect(s.read).toEqual([0]);
    expect(s.passed).toEqual([0, 1]);
    expect(s.changed).toBe(true);
  });

  it("says nothing changed when the kept lesson is what was read", () => {
    const d = readOn(startDraft(), writing("Open.", ["One.", "Two.", "Thr"]), 2);
    const s = settle(d, { opener: "Open.", cards: ["One.", "Two.", "Three."] });
    expect(s).toMatchObject({ read: [0, 1], changed: false, place: { at: "card", index: 1 } });
  });

  it("an opener left half-written is not a change, but one that reads differently is", () => {
    const d = readOn(startDraft(), writing("Open the", ["One.", "Tw"]), 0);
    expect(settle(d, { opener: "Open the door.", cards: ["One."] }).changed).toBe(false);
    expect(settle(d, { opener: "Close the door.", cards: ["One."] }).changed).toBe(true);
  });

  it("never counts a card that was not on screen, and a place past the kept lesson's last card is its end", () => {
    const d = readOn(startDraft(), writing("Open.", ["One.", "Two.", "Three."], { done: true }), 3);
    const s = settle(d, { opener: "Open.", cards: ["One.", "Two."] });
    expect(s.read).toEqual([0, 1]);
    expect(s.changed).toBe(true);
    expect(s.place).toEqual({ at: "end" });
    expect(settle(startDraft(), { opener: "o", cards: ["a"] })).toMatchObject({ read: [], passed: [], changed: false });
  });

  it("keeps what was read, in order, for the failure screen", () => {
    expect(readSoFar(readOn(startDraft(), writing("Open.", ["One.", "Two."]), 1))).toEqual(["Open.", "One."]);
  });
});

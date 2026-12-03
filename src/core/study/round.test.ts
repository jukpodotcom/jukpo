import { describe, expect, it } from "vitest";
import type { EventId, KeyPointId, QuestionId } from "../ids";
import { DEFAULT_RULES } from "../learning/rules";
import type { Question } from "../types";
import { createRound } from "./round";

const R = DEFAULT_RULES;
const q = (n: number): Question => ({
  id: `q${n}` as QuestionId,
  keyPoints: [`k${n}` as KeyPointId],
  form: "typed",
  prompt: "p",
  reference: "r",
  asks: "recall",
  taughtBy: { sentence: "s" },
});
const attempt = (n: number) => `a${n}` as EventId;

describe("the round's misses in a row", () => {
  it(
    "are the answers in the order given: a late grade lands " + "in its place, not after the misses that came since",
    async () => {
      const round = createRound(() => R);
      round.sent(q(0), attempt(0), "words");
      for (let i = 1; i <= R.lessonOfferMisses; i++) round.answered(q(i), false);
      expect(round.offer).toBe(true);
      // Right, but before the misses: the row after it stands.
      round.graded(attempt(0), true);
      expect(round.offer).toBe(true);
      expect(round.lastMissed).toBe(`k${R.lessonOfferMisses}`);
    },
  );

  it("a late miss joins the row where it was given; a right answer since still breaks it", async () => {
    const round = createRound(() => R);
    for (let i = 1; i < R.lessonOfferMisses; i++) round.answered(q(i), false);
    round.sent(q(0), attempt(0), "words");
    expect(round.offer).toBe(false);
    round.graded(attempt(0), false);
    expect(round.offer).toBe(true);
    expect(round.lastMissed).toBe("k0");

    const other = createRound(() => R);
    for (let i = 1; i < R.lessonOfferMisses; i++) other.answered(q(i), false);
    other.sent(q(0), attempt(0), "words");
    other.answered(q(9), true);
    other.graded(attempt(0), false);
    expect(other.offer).toBe(false);
  });

  it(
    "Keep practising starts the row again: a grade of an " + "answer given before it is not counted in the new one",
    async () => {
      const round = createRound(() => R);
      round.sent(q(0), attempt(0), "words");
      for (let i = 1; i <= R.lessonOfferMisses; i++) round.answered(q(i), false);
      round.keepOn();
      expect(round.offer).toBe(false);
      for (let i = 1; i < R.lessonOfferMisses; i++) round.answered(q(i), false);
      round.graded(attempt(0), false);
      expect(round.offer).toBe(false);
      round.answered(q(1), false);
      expect(round.offer).toBe(true);
    },
  );
});

import { describe, expect, it } from "vitest";
import { foldPoint, type PointAnswer } from "./cold";
import { DEFAULT_RULES } from "./rules";

const DAY = 86_400_000;

const answer = (days: number, over: Partial<PointAnswer> = {}): PointAnswer => ({
  at: days * DAY,
  form: "typed",
  claimed: "cold",
  cancelled: false,
  frozen: false,
  guessing: false,
  seenAt: null,
  outcome: null,
  leftOut: false,
  ...over,
});

describe("a key point's answers, folded", () => {
  it(
    "an answer a grade leaves out is still an exposure: the next recall survives the gap from " +
      "it, not from the answer before",
    () => {
      const survived = foldPoint([answer(10), answer(12, { leftOut: true }), answer(14)], [0], DEFAULT_RULES).survived;
      expect(survived).toEqual([10 * DAY, 2 * DAY, 2 * DAY]);
    },
  );
});

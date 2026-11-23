import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, parseRules } from "./rules";

describe("the rules", () => {
  it("hold every number of the learning design", () => {
    expect(DEFAULT_RULES).toEqual({
      coldWindowHours: 16,
      gapsDays: [1, 2, 2, 14, 60, 120],
      seenDays: 21,
      notesMinutes: 30,
      revisitFactor: 2,
      combineDays: 3,
      bankMin: 6,
      refillBelow: 2,
      revisitShare: 0.6,
      secondsPer: { tap: 20, typed: 90, card: 30, refresher: 20 },
      maxRefreshers: 3,
      firstBackDays: 7,
      twoMinuteQuestions: 3,
      prepareAhead: 2,
      selfMark: { mostly: 0.5 },
    });
  });

  it("no file, or a file that is not an object, changes nothing", () => {
    for (const text of [null, "", "{ torn", "[]", "7", "null", '"x"']) expect(parseRules(text)).toEqual(DEFAULT_RULES);
  });

  it("a good key applies and an unknown key is ignored", () => {
    expect(parseRules('{"seenDays": 30, "colour": "red"}')).toEqual({ ...DEFAULT_RULES, seenDays: 30 });
  });

  it("one bad key changes only that key", () => {
    const rules = parseRules('{"coldWindowHours": -1, "seenDays": 30, "bankMin": 2.5, "revisitShare": 7, "gapsDays": [1, 2]}');
    expect(rules).toEqual({ ...DEFAULT_RULES, seenDays: 30 });
    expect(parseRules('{"seenDays": "30", "notesMinutes": 10}')).toEqual({ ...DEFAULT_RULES, notesMinutes: 10 });
  });

  it("nested keys are checked one by one", () => {
    expect(parseRules('{"secondsPer": {"tap": 25, "typed": "slow", "card": 0}, "selfMark": {"mostly": 2}}')).toEqual({
      ...DEFAULT_RULES,
      secondsPer: { ...DEFAULT_RULES.secondsPer, tap: 25 },
    });
    expect(parseRules('{"secondsPer": 5, "selfMark": {"mostly": 0.75}}')).toEqual({ ...DEFAULT_RULES, selfMark: { mostly: 0.75 } });
  });

  it("a gaps list is taken whole or not at all", () => {
    expect(parseRules('{"gapsDays": [1, 1, 1, 7, 30, 90]}').gapsDays).toEqual([1, 1, 1, 7, 30, 90]);
    expect(parseRules('{"gapsDays": [1, 1, 1, 7, 30, "x"]}').gapsDays).toEqual(DEFAULT_RULES.gapsDays);
  });
});

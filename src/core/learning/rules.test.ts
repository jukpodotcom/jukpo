import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, parseRules } from "./rules";

describe("the rules", () => {
  it("hold every number of the learning design", () => {
    expect(DEFAULT_RULES).toEqual({
      coldWindowHours: 16,
      gapsDays: [1, 2, 14, 60, 120],
      seenDays: 21,
      notesMinutes: 30,
      revisitFactor: 2,
      combineDays: 3,
      checkWeight: 3,
      checksPerPoint: [1, 3],
      bankRange: [3, 8],
      firstBank: 2,
      refillBelow: 2,
      firstBackDays: 7,
      prepareAhead: 1,
      selfMark: { mostly: 0.5 },
      learnedSuccesses: 2,
      dropMisses: 2,
      retryDays: 1,
      typedAfterUntyped: 1,
      gradeBatch: 3,
      retireDisputes: 2,
      rewritesPerDay: 3,
      retireQuoteFails: 2,
      transferUnseen: 1,
      notesHintShows: 3,
      holdingGapIndex: 2,
      holdingDays: 5,
      learnedDays: 3,
      holdingSpanDays: 21,
      reviewBlock: 5,
      relearnTries: 3,
      relearnSpacing: 2,
      partlyRevisit: 2,
      answerMaxChars: 4000,
      splitPoints: 5,
      splitPartlyPoints: 2,
      splitPartlyDays: 3,
      mergeSuccesses: 3,
      mergeWords: 3,
      offerSnoozeDays: 30,
      lessonOfferMisses: 2,
      undoSeconds: 10,
    });
  });

  it("no file, or a file that is not an object, changes nothing", () => {
    for (const text of [null, "", "{ torn", "[]", "7", "null", '"x"']) expect(parseRules(text)).toEqual(DEFAULT_RULES);
  });

  it("a good key applies and an unknown key is ignored", () => {
    expect(parseRules('{"seenDays": 30, "colour": "red"}')).toEqual({ ...DEFAULT_RULES, seenDays: 30 });
  });

  it("one bad key changes only that key", () => {
    const rules = parseRules('{"coldWindowHours": -1, "seenDays": 30, "bankRange": [5, 2], "gapsDays": [1, 2]}');
    expect(rules).toEqual({ ...DEFAULT_RULES, seenDays: 30 });
    expect(parseRules('{"seenDays": "30", "notesMinutes": 10}')).toEqual({ ...DEFAULT_RULES, notesMinutes: 10 });
  });

  it("a first bank larger than the bank is refused, and follows a smaller bank", () => {
    expect(parseRules('{"firstBank": 3}').firstBank).toBe(3);
    expect(parseRules('{"firstBank": 7}').firstBank).toBe(DEFAULT_RULES.firstBank);
    expect(parseRules('{"firstBank": 0}').firstBank).toBe(DEFAULT_RULES.firstBank);
    expect(parseRules('{"bankRange": [1, 4]}').firstBank).toBe(1);
  });

  it("the check and bank sizes apply as whole pairs, or fall back", () => {
    expect(parseRules('{"checkWeight": 2, "checksPerPoint": [1, 2], "bankRange": [4, 6]}')).toEqual({
      ...DEFAULT_RULES,
      checkWeight: 2,
      checksPerPoint: [1, 2],
      bankRange: [4, 6],
    });
    for (const bad of ['"x"', "[1]", "[1, 2, 3]", "[0, 2]", "[3, 2]", "[1.5, 2]", '[1, "2"]']) {
      expect(parseRules(`{"checksPerPoint": ${bad}, "bankRange": ${bad}}`)).toEqual(DEFAULT_RULES);
    }
    expect(parseRules('{"checkWeight": 0}').checkWeight).toBe(DEFAULT_RULES.checkWeight);
  });

  it("nested keys are checked one by one", () => {
    expect(parseRules('{"selfMark": {"mostly": 2}}')).toEqual(DEFAULT_RULES);
    expect(parseRules('{"selfMark": 5}')).toEqual(DEFAULT_RULES);
    expect(parseRules('{"selfMark": {"mostly": 0.75}}')).toEqual({ ...DEFAULT_RULES, selfMark: { mostly: 0.75 } });
  });

  it("a gaps list is taken whole or not at all", () => {
    expect(parseRules('{"gapsDays": [1, 1, 7, 30, 90]}').gapsDays).toEqual([1, 1, 7, 30, 90]);
    expect(parseRules('{"gapsDays": [1, 1, 7, 30, "x"]}').gapsDays).toEqual(DEFAULT_RULES.gapsDays);
  });

  it("a gaps list that decreases is refused, and a revisit factor under 1", () => {
    expect(parseRules('{"gapsDays": [120, 60, 14, 2, 1]}').gapsDays).toEqual(DEFAULT_RULES.gapsDays);
    expect(parseRules('{"gapsDays": [1, 1, 1, 1, 1]}').gapsDays).toEqual([1, 1, 1, 1, 1]);
    expect(parseRules('{"revisitFactor": 0.5}').revisitFactor).toBe(2);
    expect(parseRules('{"revisitFactor": 1}').revisitFactor).toBe(1);
  });

  it("the later keys apply one by one and fall back on their own", () => {
    expect(
      parseRules(
        '{"learnedSuccesses": 4, "dropMisses": 0, "holdingGapIndex": 4, "reviewBlock": 8, "partlyRevisit": 0}',
      ),
    ).toEqual({
      ...DEFAULT_RULES,
      learnedSuccesses: 4,
      holdingGapIndex: 4,
      reviewBlock: 8,
    });
    expect(parseRules('{"holdingGapIndex": 5}').holdingGapIndex).toBe(2);
    // The lesson offer after misses in a row reads its old name ("stopAfterMisses") too; the new name wins.
    expect(parseRules('{"stopAfterMisses": 3}').lessonOfferMisses).toBe(3);
    expect(parseRules('{"stopAfterMisses": 3, "lessonOfferMisses": 4}').lessonOfferMisses).toBe(4);
    expect(parseRules('{"holdingDays": 0, "holdingSpanDays": 30}')).toMatchObject({
      holdingDays: 5,
      holdingSpanDays: 30,
    });
    expect(parseRules('{"answerMaxChars": 500}').answerMaxChars).toBe(500);
    expect(parseRules('{"answerMaxChars": 0}').answerMaxChars).toBe(4000);
    expect(parseRules('{"gradeBatch": 2.5, "retireDisputes": "2", "notesHintShows": 0}')).toEqual({
      ...DEFAULT_RULES,
      notesHintShows: 0,
    });
  });

  it("a cold window or a retry of no length is not usable: the defaults stay", () => {
    expect(parseRules('{"coldWindowHours": 0, "retryDays": 0}')).toEqual(DEFAULT_RULES);
    expect(parseRules('{"coldWindowHours": 8, "retryDays": 0.5}')).toEqual({
      ...DEFAULT_RULES,
      coldWindowHours: 8,
      retryDays: 0.5,
    });
  });
});

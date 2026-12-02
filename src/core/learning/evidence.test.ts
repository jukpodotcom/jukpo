/**
 * What a typed answer settles, graded by the model first; and the older agreement of the learner's mark with the
 * model's, unchanged.
 */
import { describe, expect, it } from "vitest";
import type { KeyPointId } from "../ids";
import type { Grade, Mark } from "../types";
import { readAnswer, waitsForModel } from "./evidence";

const K = "k_1" as KeyPointId;
const TEXT = "When a node joins, only the keys in the arc before it move.";
const model = (mark: Mark | "untested", quote?: string): Grade => ({
  by: { kind: "model", provider: "openai", model: "m" },
  points: { [K]: { mark, ...(quote ? { quote } : {}) } },
});
const learner = (mark: Mark): Grade => ({ by: { kind: "learner" }, points: { [K]: { mark } } });
const read = (grades: Grade[], disputed = false) =>
  readAnswer({ form: "typed", answer: { text: TEXT }, grades, disputed }, K);

describe("a typed answer graded by the model alone", () => {
  it("is confirmed at the model's mark when its quote is in the answer, Partly and Not yet too", () => {
    expect(read([model("gotIt", "only the keys in the arc before it move")]).outcome).toEqual({
      mark: "gotIt",
      confirmed: true,
      pending: false,
      timing: "gotIt",
      error: false,
    });
    expect(read([model("partly")]).outcome).toMatchObject({ mark: "partly", confirmed: true, timing: "partly" });
    expect(read([model("notYet")]).outcome).toMatchObject({ mark: "notYet", confirmed: true, timing: "notYet" });
  });

  it("reads a Got it or Mostly whose quote is not in the answer as Partly, confirmed", () => {
    expect(read([model("mostly", "virtual nodes spread the load evenly")]).outcome).toMatchObject({
      mark: "partly",
      confirmed: true,
      timing: "partly",
    });
  });

  it("disputed: settles nothing, and is timed as Got it, the learner's claim", () => {
    expect(read([model("notYet")], true).outcome).toEqual({
      mark: "notYet",
      confirmed: false,
      pending: false,
      timing: "gotIt",
      error: false,
    });
  });

  it(
    "before any grade: no outcome, nothing times it, and it waits for the model; left out once " + "the model says so",
    () => {
      expect(read([])).toEqual({ outcome: null, leftOut: false });
      expect(waitsForModel({ answer: { text: TEXT }, grades: [] })).toBe(true);
      expect(waitsForModel({ answer: { text: TEXT }, grades: [model("partly")] })).toBe(false);
      expect(read([model("untested")])).toEqual({ outcome: null, leftOut: true });
    },
  );
});

describe("a typed answer the learner marked too", () => {
  it(
    "keeps the agreement rule: confirmed only when both agree, the lower standing; a dispute " +
      "times it by the learner's mark",
    () => {
      expect(
        read([learner("gotIt"), model("mostly", "only the keys in the arc before it move")]).outcome,
      ).toMatchObject({
        mark: "mostly",
        confirmed: true,
        timing: "mostly",
      });
      expect(read([learner("gotIt"), model("notYet")]).outcome).toMatchObject({
        mark: "notYet",
        confirmed: false,
        timing: "notYet",
      });
      expect(read([learner("gotIt"), model("notYet")], true).outcome).toMatchObject({
        mark: "notYet",
        confirmed: false,
        timing: "gotIt",
      });
      // The learner's mark alone waits for the model.
      expect(read([learner("partly")]).outcome).toMatchObject({
        mark: "partly",
        confirmed: false,
        pending: true,
        timing: "partly",
      });
    },
  );
});

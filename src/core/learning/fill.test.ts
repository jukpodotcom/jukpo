import { describe, expect, it } from "vitest";
import type { FillGap } from "../types";
import { checkFill, fillAnswer, normalise, parseNumber, promptParts, validateFillQuestion } from "./fill";
import { tapGrade } from "./taps";
import { tid } from "../testkit";

const text = (...accepted: string[]): FillGap => ({ kind: "text", accepted });
const number = (value: number, tolerance = 0, unit?: string): FillGap => ({ kind: "number", value, tolerance, ...(unit ? { unit } : {}) });
const q = (prompt: string, ...gaps: FillGap[]) => ({ prompt, gaps });

describe("normalising a text answer", () => {
  it("ignores case, accents, spacing, hyphens, a leading article and punctuation at the ends", () => {
    expect(normalise("  The  Mod-N Scheme. ")).toBe("mod n scheme");
    expect(normalise("Café")).toBe(normalise("cafe"));
    expect(normalise("an Apple!")).toBe("apple");
    expect(normalise("don’t")).toBe("dont");
    expect(normalise("a")).toBe("a");
    expect(normalise("...")).toBe("");
  });
});

describe("reading a number", () => {
  it("reads plain, grouped, decimal, fraction, signed and unit-carrying answers", () => {
    const cases: [string, number | null][] = [
      ["42", 42], ["-3", -3], ["−3", -3], ["0.5", 0.5], [".5", 0.5], ["1,000", 1000], ["1 000", 1000], ["1_000_000", 1e6], ["1,5", 1.5], ["0,25", 0.25], ["1,000.5", 1000.5],
      ["1/4", 0.25], ["2.5 km", 2.5], ["50%", 50], ["1e3", 1000], ["  7  ", 7], ["about nine", null], ["", null], ["1/0", null], ["abc 4", null],
    ];
    for (const [given, want] of cases) expect(parseNumber(given), given).toBe(want);
  });
});

describe("checking a fill question", () => {
  it("a text gap takes any accepted answer, normalised, and nothing else", () => {
    const k = q("The [[1]] node owns it.", text("next", "following"));
    expect(checkFill(k, ["Next"]).right).toBe(true);
    expect(checkFill(k, [" the following. "]).right).toBe(true);
    expect(checkFill(k, ["nxt"]).right).toBe(false);
    expect(checkFill(k, [""]).right).toBe(false);
    expect(checkFill(k, []).right).toBe(false);
    expect(checkFill(k, ["previous"])).toMatchObject({ right: false, answer: ["next"], gaps: [{ right: false, given: "previous", expected: "next" }] });
  });

  it("a number gap is right within its tolerance, edges included, and shows its range", () => {
    const k = q("How many?", number(4, 1, "keys"));
    for (const [given, right] of [["4", true], ["3", true], ["5", true], ["5.0001", false], ["2.9", false], ["4 keys", true], ["four", false]] as const) expect(checkFill(k, [given]).right, given).toBe(right);
    expect(checkFill(k, ["9"]).answer).toEqual(["between 3 and 5 keys"]);
    expect(checkFill(q("n", number(0.3)), ["0.30000000000000004"]).right).toBe(true);
    expect(checkFill(q("n", number(12, 0, "%")), ["12"]).answer).toEqual(["12 %"]);
  });

  it("is right only when every gap is; there is no part credit", () => {
    const k = q("[[1]] moves [[2]]", text("ring"), number(10));
    expect(checkFill(k, ["ring", "10"]).right).toBe(true);
    expect(checkFill(k, ["ring", "11"])).toMatchObject({ right: false, gaps: [{ right: true }, { right: false }] });
    expect(checkFill(k, ["ring"]).right).toBe(false);
  });

  it("grades whole, by code, on every key point, and records its entries", () => {
    const keyPoints = [tid("k", 1), tid("k", 2)];
    expect(tapGrade({ keyPoints }, checkFill(q("[[1]]", text("a")), ["a"]))).toEqual({ by: { kind: "code" }, points: { [keyPoints[0]!]: { mark: "gotIt" }, [keyPoints[1]!]: { mark: "gotIt" } } });
    expect(tapGrade({ keyPoints }, checkFill(q("[[1]]", text("a")), ["b"])).points[keyPoints[0]!]).toEqual({ mark: "notYet" });
    expect(fillAnswer(["a", "b"])).toEqual({ gaps: ["a", "b"] });
  });
});

describe("a prompt's gaps", () => {
  it("is cut at the markers, and a marker for no gap stays as text", () => {
    expect(promptParts("A [[1]] and a [[2]].", 2)).toEqual(["A ", { gap: 0 }, " and a ", { gap: 1 }, "."]);
    expect(promptParts("No gap here", 1)).toEqual(["No gap here"]);
    expect(promptParts("One [[1]] and [[2]]", 1)).toEqual(["One ", { gap: 0 }, " and [[2]]"]);
  });
});

describe("a fill question that can be asked", () => {
  it("has 1 or 2 gaps, with accepted answers that differ once normalised and a sensible number", () => {
    expect(validateFillQuestion(q("A [[1]].", text("ring")))).toBeNull();
    expect(validateFillQuestion(q("How many?", number(4, 1, "keys")))).toBeNull();
    expect(validateFillQuestion(q("x", text("a"), text("b"), text("c")))).toMatch(/1 or 2/);
    expect(validateFillQuestion(q("[[1]]"))).toMatch(/1 or 2/);
    expect(validateFillQuestion(q("[[1]]", text("Ring", "the ring")))).toMatch(/same/);
    expect(validateFillQuestion(q("[[1]]", text("")))).toMatch(/accepted/);
    expect(validateFillQuestion(q("[[1]]", text(...Array.from({ length: 7 }, (_, i) => `w${i}`))))).toMatch(/accepted/);
    expect(validateFillQuestion(q("n", number(1, -1)))).toMatch(/tolerance/);
    expect(validateFillQuestion(q("n", number(Number.NaN)))).toMatch(/value/);
    expect(validateFillQuestion(q("n", number(1, 0, "a very long unit")))).toMatch(/unit/);
  });

  it("marks every gap once, or none", () => {
    expect(validateFillQuestion(q("[[1]] and [[2]]", text("a"), text("b")))).toBeNull();
    expect(validateFillQuestion(q("[[1]] and [[1]]", text("a"), text("b")))).toMatch(/twice/);
    expect(validateFillQuestion(q("[[1]] only", text("a"), text("b")))).toMatch(/every gap or none/);
    expect(validateFillQuestion(q("[[2]]", text("a")))).toMatch(/does not have/);
    expect(validateFillQuestion(q("Where? Say it.", text("a"), text("b")))).toBeNull();
  });
});

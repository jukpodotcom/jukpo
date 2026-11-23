import { describe, expect, it } from "vitest";
import { fakePort } from "../fake-port";
import type { OptionId } from "../ids";
import { tid } from "../testkit";
import type { TapQuestion } from "../types";
import { checkTap, layoutTap, tapAnswer, tapGrade, validateTapQuestion } from "./taps";

const o = (n: number) => tid("o", n) as OptionId;
type Opt = TapQuestion["options"][number];
const q = (shape: TapQuestion["shape"], options: Opt[], key: OptionId[]): TapQuestion => ({
  id: tid("q", 1), keyPoints: [tid("k", 1), tid("k", 2)], type: "recall", taughtBy: { sentence: "s" }, form: "tap", shape, prompt: "p", options, key,
});
const opt = (n: number, text: string, extra: Partial<Opt> = {}): Opt => ({ id: o(n), text, ...extra });

const choose = q("choose", [opt(1, "a ring", { }), opt(2, "mod 9", { feedback: "Mod moves nearly every key." }), opt(3, "a seed", { feedback: "A new seed moves them all." })], [o(1)]);
const spot = q("spot", [opt(1, "one"), opt(2, "two"), opt(3, "three", { feedback: "Three skips a step." }), opt(4, "four", { feedback: "Four repeats one." })], [o(3), o(4)]);
const order = q("order", [opt(1, "first"), opt(2, "second"), opt(3, "third")], [o(2), o(3), o(1)]);
const match = q("match", [opt(1, "L1", { side: "left" }), opt(2, "L2", { side: "left" }), opt(3, "R1", { side: "right" }), opt(4, "R2", { side: "right" })], [o(4), o(3)]);

describe("checking a tap", () => {
  it("choose: the one right option is right, any other is wrong with its misconception", () => {
    expect(checkTap(choose, [o(1)])).toEqual({ right: true, feedback: [], answer: ["a ring"] });
    expect(checkTap(choose, [o(2)])).toMatchObject({ right: false, feedback: ["Mod moves nearly every key."], answer: ["a ring"] });
    expect(checkTap(choose, []).right).toBe(false);
    expect(checkTap(choose, [o(1), o(2)]).right).toBe(false);
  });

  it("spot: exactly the wrong steps, in any order; a wrong answer shows every wrong step's text, picked or missed", () => {
    expect(checkTap(spot, [o(4), o(3)])).toMatchObject({ right: true, feedback: [] });
    expect(checkTap(spot, [o(3)])).toMatchObject({ right: false, feedback: ["Three skips a step.", "Four repeats one."] });
    expect(checkTap(spot, [o(3), o(4), o(2)])).toMatchObject({ right: false, feedback: ["Three skips a step.", "Four repeats one."] });
    expect(checkTap(spot, [o(2)]).feedback).toEqual(["Three skips a step.", "Four repeats one."]);
  });

  it("order: only the whole right order; a partial or near order is wrong", () => {
    expect(checkTap(order, [o(2), o(3), o(1)]).right).toBe(true);
    expect(checkTap(order, [o(2), o(1), o(3)]).right).toBe(false);
    expect(checkTap(order, [o(2), o(3)]).right).toBe(false);
    expect(checkTap(order, [o(1), o(2), o(3)]).answer).toEqual(["second", "third", "first"]);
  });

  it("match: the right partners in the left order; a swap is wrong", () => {
    expect(checkTap(match, [o(4), o(3)])).toEqual({ right: true, feedback: [], answer: ["L1 → R2", "L2 → R1"] });
    expect(checkTap(match, [o(3), o(4)]).right).toBe(false);
    expect(checkTap(match, [o(4)]).right).toBe(false);
  });

  it("an answer that repeats an option or names a stranger is wrong, never a throw", () => {
    expect(checkTap(order, [o(2), o(2), o(3)]).right).toBe(false);
    expect(checkTap(choose, [o(9)]).right).toBe(false);
    expect(checkTap(match, [o(4), o(4)]).right).toBe(false);
  });

  it("grades whole, on every key point, and records the options picked", () => {
    expect(tapGrade(choose, checkTap(choose, [o(1)])).points).toEqual({ [tid("k", 1)]: { mark: "gotIt" }, [tid("k", 2)]: { mark: "gotIt" } });
    expect(tapGrade(choose, checkTap(choose, [o(2)])).points[tid("k", 2)]).toEqual({ mark: "notYet" });
    expect(tapGrade(choose, checkTap(choose, [o(1)])).by).toEqual({ kind: "code" });
    expect(tapAnswer([o(2), o(1)])).toEqual({ options: [o(2), o(1)] });
  });
});

describe("laying a tap out", () => {
  const ids = (l: ReturnType<typeof layoutTap>) => (l.shape === "match" ? [...l.left, ...l.right] : l.options).map((x) => x.id);

  it("shows every option once, and the same way for the same seed", () => {
    const a = layoutTap(spot, fakePort({}, { seed: 7 }).random);
    const b = layoutTap(spot, fakePort({}, { seed: 7 }).random);
    expect(ids(a)).toEqual(ids(b));
    expect([...ids(a)].sort()).toEqual(spot.options.map((x) => x.id).sort());
  });

  it("differs between seeds", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) seen.add(ids(layoutTap(spot, fakePort({}, { seed }).random)).join());
    expect(seen.size).toBeGreaterThan(1);
  });

  it("a match keeps the left column as written and shuffles only the right", () => {
    for (let seed = 1; seed <= 6; seed++) {
      const l = layoutTap(match, fakePort({}, { seed }).random);
      if (l.shape !== "match") throw new Error("shape");
      expect(l.left.map((x) => x.id)).toEqual([o(1), o(2)]);
      expect(l.right.map((x) => x.id).sort()).toEqual([o(3), o(4)]);
    }
  });

  it("an order never arrives solved", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const l = layoutTap(order, fakePort({}, { seed }).random);
      expect(ids(l)).not.toEqual(order.key);
    }
  });
});

describe("validating a tap question", () => {
  const bad = (question: TapQuestion) => validateTapQuestion(question);
  it("accepts a question whose key fits its shape", () => {
    for (const x of [choose, spot, order, match]) expect(validateTapQuestion(x)).toBeNull();
  });
  it("choose: exactly one key", () => {
    expect(bad({ ...choose, key: [] })).not.toBeNull();
    expect(bad({ ...choose, key: [o(1), o(2)] })).not.toBeNull();
    expect(bad({ ...choose, key: [o(9)] })).not.toBeNull();
  });
  it("spot: at least one key, all options", () => {
    expect(bad({ ...spot, key: [] })).not.toBeNull();
    expect(bad({ ...spot, key: [o(3), o(3)] })).not.toBeNull();
    expect(bad({ ...spot, key: [o(9)] })).not.toBeNull();
  });
  it("order: a full permutation", () => {
    expect(bad({ ...order, key: [o(1), o(2)] })).not.toBeNull();
    expect(bad({ ...order, key: [o(1), o(2), o(2)] })).not.toBeNull();
    expect(bad({ ...order, key: [o(1), o(2), o(9)] })).not.toBeNull();
  });
  it("match: equal sides, one right partner per left, each once, right-hand only", () => {
    expect(bad({ ...match, key: [o(4)] })).not.toBeNull();
    expect(bad({ ...match, key: [o(4), o(4)] })).not.toBeNull();
    expect(bad({ ...match, key: [o(1), o(3)] })).not.toBeNull();
    expect(bad({ ...match, options: [opt(1, "L1", { side: "left" }), opt(2, "L2", { side: "left" }), opt(3, "R1", { side: "right" })], key: [o(3), o(3)] })).not.toBeNull();
    expect(bad({ ...match, options: match.options.map((x) => (x.id === o(4) ? opt(4, "R2") : x)) })).not.toBeNull();
  });
  it("sides belong to a match only, and a question has two options at least", () => {
    expect(bad({ ...choose, options: choose.options.map((x, i) => (i === 0 ? { ...x, side: "left" as const } : x)) })).not.toBeNull();
    expect(bad({ ...choose, options: [choose.options[0]!], key: [o(1)] })).not.toBeNull();
  });
});

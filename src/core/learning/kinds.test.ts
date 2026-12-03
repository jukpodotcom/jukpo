import { describe, expect, it } from "vitest";
import { kindOf, varietyOf, type KindFacts } from "./kinds";

const tap = (shape: NonNullable<KindFacts["shape"]>, over: Partial<KindFacts> = {}): KindFacts => ({
  form: "tap",
  asks: "classify",
  shape,
  ...over,
});
const typed = (over: Partial<KindFacts> = {}): KindFacts => ({ form: "typed", asks: "explain", ...over });
const fill = (gaps: KindFacts["gaps"], over: Partial<KindFacts> = {}): KindFacts => ({
  form: "fill",
  asks: "recall",
  gaps,
  ...over,
});

describe("the kind of a question", () => {
  it("is none for a plain question: a choice, an order, a match, a spot, a typed answer that is not a recall", () => {
    for (const q of [tap("choose"), tap("order"), tap("match"), tap("spot"), typed()]) expect(kindOf(q)).toBeNull();
  });

  it("is the mechanic where the shape or a field makes it one", () => {
    expect(kindOf(tap("sort"))).toBe("sort");
    expect(kindOf(tap("label"))).toBe("label");
    expect(kindOf(tap("choose", { reason: "why" }))).toBe("reason");
    expect(kindOf(typed({ language: "python" }))).toBe("code");
    expect(kindOf(fill([{ kind: "text", accepted: ["a"] }]))).toBe("cloze");
    expect(
      kindOf(
        fill([
          { kind: "text", accepted: ["a"] },
          { kind: "text", accepted: ["b"] },
        ]),
      ),
    ).toBe("cloze");
    expect(kindOf(fill([{ kind: "number", value: 1, tolerance: 0 }]))).toBe("number");
  });

  it("is the type's own where the type is a way of asking, which wins over the mechanic's", () => {
    expect(kindOf(typed({ asks: "teach" }))).toBe("teach");
    expect(kindOf(typed({ asks: "recall" }))).toBe("cue");
    expect(kindOf(tap("choose", { asks: "predict" }))).toBe("predict");
    expect(kindOf(fill([{ kind: "number", value: 1, tolerance: 0 }], { asks: "predict" }))).toBe("predict");
  });

  it("is a flaw for a critique on a spot, and a mechanic's kind comes before it", () => {
    expect(kindOf(tap("spot", { asks: "critique" }))).toBe("flaw");
    expect(kindOf(typed({ asks: "critique" }))).toBeNull();
    expect(kindOf(tap("sort", { asks: "critique" }))).toBe("sort");
    expect(kindOf(tap("spot", { asks: "diagnose" }))).toBeNull();
  });

  it("has a way of asking for every question: its kind, or plain", () => {
    expect(varietyOf(tap("sort"))).toBe("sort");
    expect(varietyOf(tap("order"))).toBe("plain");
    expect(varietyOf(typed())).toBe("plain");
    expect(varietyOf(typed({ asks: "recall" }))).toBe("cue");
  });
});

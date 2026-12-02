import { describe, expect, it } from "vitest";
import { kindOf, varietyOf, type KindFacts } from "./kinds";

const tap = (shape: NonNullable<KindFacts["shape"]>, over: Partial<KindFacts> = {}): KindFacts => ({
  form: "tap",
  type: "recall",
  shape,
  ...over,
});
const typed = (over: Partial<KindFacts> = {}): KindFacts => ({ form: "typed", type: "recall", ...over });
const fill = (gaps: KindFacts["gaps"], over: Partial<KindFacts> = {}): KindFacts => ({
  form: "fill",
  type: "recall",
  gaps,
  ...over,
});

describe("the kind of a question", () => {
  it("is none for a plain question: a choice, an order, a match, a spot, a typed answer", () => {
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

  it("is the framing where one is set, which wins over the mechanic's", () => {
    expect(kindOf(typed({ frame: "teach" }))).toBe("teach");
    expect(kindOf(typed({ frame: "cue" }))).toBe("cue");
    expect(kindOf(tap("choose", { frame: "predict" }))).toBe("predict");
    expect(kindOf(fill([{ kind: "number", value: 1, tolerance: 0 }], { frame: "predict" }))).toBe("predict");
  });

  it("is a flaw for a spot-the-error question, and a mechanic's kind comes before it", () => {
    expect(kindOf(tap("spot", { type: "spotError" }))).toBe("flaw");
    expect(kindOf(typed({ type: "spotError" }))).toBeNull();
    expect(kindOf(tap("sort", { type: "spotError" }))).toBe("sort");
    expect(kindOf(tap("spot", { type: "recall" }))).toBeNull();
  });

  it("has a way of asking for every question: its kind, or plain", () => {
    expect(varietyOf(tap("sort"))).toBe("sort");
    expect(varietyOf(tap("order"))).toBe("plain");
    expect(varietyOf(typed())).toBe("plain");
    expect(varietyOf(typed({ frame: "cue" }))).toBe("cue");
  });
});

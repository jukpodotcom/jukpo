import { describe, expect, it } from "vitest";
import { markSpans } from "../../src/ui/content/prose/spans";

describe("where highlights sit in a run of text", () => {
  const text = "A new node takes keys from its neighbour only.";
  it("finds each, in order", () => {
    expect(markSpans(text, ["neighbour", "A new node"])).toEqual([[0, 10], [31, 40]]);
  });
  it("merges a partly overlapping pair and one inside another", () => {
    expect(markSpans(text, ["node takes keys", "takes keys from its", "keys"])).toEqual([[6, 30]]);
  });
  it("ignores a quote that is not there, and an empty one", () => {
    expect(markSpans(text, ["absent", ""])).toEqual([]);
  });
});

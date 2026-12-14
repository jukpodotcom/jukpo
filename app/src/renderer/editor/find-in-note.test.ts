import { describe, expect, it } from "vitest";
import { findIn } from "./find-in-note";

describe("findIn", () => {
  it("finds every match in order, ignoring case", () => {
    expect(findIn("Flour, then more FLOUR and flouring", "flour")).toEqual([
      { from: 0, to: 5 },
      { from: 17, to: 22 },
      { from: 27, to: 32 },
    ]);
  });

  it("never lets matches overlap", () => {
    expect(findIn("aaaa", "aa")).toEqual([
      { from: 0, to: 2 },
      { from: 2, to: 4 },
    ]);
  });

  it("takes the words literally, punctuation included", () => {
    expect(findIn("cost (approx.) $5.00 or 5x00", "$5.00")).toEqual([{ from: 15, to: 20 }]);
    expect(findIn("a+b and ab", "a+b")).toEqual([{ from: 0, to: 3 }]);
  });

  it("keeps offsets right past letters whose case changes their length", () => {
    expect(findIn("İstanbul ist", "ist")).toEqual([{ from: 9, to: 12 }]);
    expect(findIn("Ünïcode ÜNÏ", "ünï")).toEqual([
      { from: 0, to: 3 },
      { from: 8, to: 11 },
    ]);
  });

  it("finds nothing for no words", () => {
    expect(findIn("anything", "")).toEqual([]);
  });
});

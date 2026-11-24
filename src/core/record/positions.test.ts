import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { monthOf } from "./calendar";
import { between, isPos, spread } from "./positions";

describe("positions", () => {
  it("make a first one, one after the last and one before the first", () => {
    const first = between(null, null);
    expect(isPos(first)).toBe(true);
    expect(between(first, null) > first).toBe(true);
    expect(between(null, first) < first).toBe(true);
    expect(isPos(between(null, first))).toBe(true);
  });

  it("are strictly between two neighbours, however often one gap is split", () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 200 }), (goLeft) => {
        let a: string | null = null;
        let b: string | null = null;
        for (const left of goLeft) {
          const m = between(a, b);
          expect(isPos(m)).toBe(true);
          if (a !== null) expect(m > a).toBe(true);
          if (b !== null) expect(m < b).toBe(true);
          if (left) b = m;
          else a = m;
        }
      }),
    );
  });

  it("a position between any two sorted valid positions exists", () => {
    const pos = fc.stringMatching(/^[0-9a-z]{0,5}[1-9a-z]$/);
    fc.assert(
      fc.property(pos, pos, (x, y) => {
        fc.pre(x !== y);
        const [lo, hi] = x < y ? [x, y] : [y, x];
        const m = between(lo, hi);
        expect(m > lo && m < hi && isPos(m)).toBe(true);
      }),
    );
  });

  it("two devices making a position in one gap may agree, and neither breaks the order", () => {
    expect(between("a", "c")).toBe(between("a", "c"));
    expect(between("b", "b") > "b").toBe(true);
  });

  it("spread gives increasing positions", () => {
    const p = spread(50);
    expect(p).toHaveLength(50);
    expect([...p].sort()).toEqual(p);
    expect(new Set(p).size).toBe(50);
  });
});

describe("monthOf", () => {
  it("names the UTC month", () => {
    expect(monthOf(Date.UTC(2026, 10, 22, 12))).toBe("2026-11");
    expect(monthOf(Date.UTC(2026, 11, 31, 23, 59, 59, 999))).toBe("2026-12");
    expect(monthOf(Date.UTC(2027, 0, 1))).toBe("2027-01");
    expect(monthOf(Date.UTC(2028, 1, 29))).toBe("2028-02");
    expect(monthOf(Date.UTC(2028, 2, 1) - 1)).toBe("2028-02");
    expect(monthOf(0)).toBe("1970-01");
  });
});

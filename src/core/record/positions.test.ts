import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { monthOf } from "./calendar";
import { between, isPos, makeRoom, spread } from "./positions";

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

describe("makeRoom", () => {
  /** Siblings as replay orders them: by position, then by id. */
  const ordered = (xs: { id: string; pos: string }[]) =>
    [...xs]
      .sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((x) => x.id);

  it("goes between two siblings that tie, by moving those after the gap that tie with the one before it", () => {
    expect(makeRoom(["i", "i"], 1)).toEqual({
      slots: [between("i", null)],
      moves: [{ index: 1, pos: between(between("i", null), null) }],
    });
    expect(makeRoom(["a", "i", "i", "i", "r"], 2, 2).moves.map((m) => m.index)).toEqual([2, 3]);
    // no tie across the gap: nothing moves
    expect(makeRoom(["i", "i", "r"], 2)).toEqual({ slots: [between("i", "r")], moves: [] });
    expect(makeRoom([], 0, 3)).toEqual({ slots: spread(3), moves: [] });
  });

  it(
    "puts the new siblings at the index asked, in order, and keeps every other in its " +
      "order, whatever ties and ids there are",
    () => {
      const pos = fc.constantFrom("4", "8", "i", "i4", "r");
      fc.assert(
        fc.property(
          fc.array(pos, { maxLength: 8 }),
          fc.nat(),
          fc.integer({ min: 1, max: 3 }),
          fc.array(fc.string({ minLength: 1, maxLength: 3 }), { minLength: 3, maxLength: 3 }),
          (raw, at, count, fresh) => {
            const order = [...raw].sort();
            const old: { id: string; pos: string }[] = order.map((p, i) => ({
              id: `s${String(i).padStart(2, "0")}`,
              pos: p,
            }));
            const index = at % (order.length + 1);
            const { slots, moves } = makeRoom(order, index, count);
            for (const m of moves) old[m.index] = { ...old[m.index]!, pos: m.pos };
            const made = slots.map((p, i) => ({ id: `${fresh[i]!}#${i}`, pos: p }));
            expect([...slots, ...moves.map((m) => m.pos)].every(isPos)).toBe(true);
            const ids = old.map((x) => x.id);
            expect(ordered([...old, ...made])).toEqual([
              ...ids.slice(0, index),
              ...made.map((m) => m.id),
              ...ids.slice(index),
            ]);
          },
        ),
      );
    },
  );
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

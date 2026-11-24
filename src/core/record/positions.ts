/**
 * Fractional positions: how order is kept without lists. Every sibling (an
 * idea in an area, a key point in an idea, an area in a Space) has a `Pos`, a
 * string compared by code unit; a move or an insertion makes one new `Pos`
 * between two neighbours and touches nothing else, so two devices moving
 * different siblings never write the same register.
 *
 * Hides: the alphabet and the midpoint arithmetic. What a caller may rely on:
 * - `between(a, b)` is strictly between `a` and `b` (null is "no neighbour":
 *   before the first, after the last) and is a valid `Pos`;
 * - a valid `Pos` is non-empty, of 0-9a-z, and does not end in "0" (so there
 *   is always room before it);
 * - two devices making a position in the same gap may make the same one;
 *   siblings with equal positions are ordered by id (see replay), so that is
 *   harmless;
 * - `spread(n)` gives n increasing positions, for events that place several
 *   things at once.
 */
export type Pos = string;

const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length;
const digit = (s: string, i: number) => (i < s.length ? DIGITS.indexOf(s.charAt(i)) : 0);

export const isPos = (x: unknown): x is Pos => typeof x === "string" && /^[0-9a-z]*[1-9a-z]$/.test(x);

/** A string strictly between `a` ("" for none) and `b` (null for none), a < b. */
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    // Skip the prefix they share, reading `a` as padded with zeros.
    let n = 0;
    while (digit(a, n) === digit(b, n) && n < b.length) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const lo = digit(a, 0);
  const hi = b === null ? BASE : digit(b, 0);
  if (hi - lo > 1) return DIGITS.charAt(Math.floor((lo + hi) / 2));
  // Consecutive digits: either `b` goes on, and its first digit is already between, or we extend `a`.
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS.charAt(lo) + midpoint(a.slice(1), null);
}

export function between(a: Pos | null, b: Pos | null): Pos {
  if (a !== null && b !== null && a >= b) {
    // Equal or inverted neighbours (two devices made the same one): go just after `a`.
    return midpoint(a, null);
  }
  return midpoint(a ?? "", b);
}

export function spread(count: number): Pos[] {
  const out: Pos[] = [];
  let last: Pos | null = null;
  for (let i = 0; i < count; i++) {
    last = between(last, null);
    out.push(last);
  }
  return out;
}

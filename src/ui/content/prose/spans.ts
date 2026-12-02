/**
 * Where the learner's highlights fall in a piece of text, as pieces of its leaves (its runs of plain text, in
 * reading order), so each piece can be drawn marked and say which highlight it is.
 *
 * Hides how a quote is found: it is what the learner selected, with its whitespace run together, so it is matched over
 * the whole text with whitespace runs counted as one space. It may cross bold words, inline code and the break between
 * two blocks (the caller gives a leaf of whitespace for each break); a leaf that is drawn rather than text (a formula)
 * is given as `UNMATCHED` and no quote matches through it. A quote is found once: at its place if it has one (`placeAt`
 * says where words selected are; of the appearances of its words, the one whose text around fits the place's best, then
 * the one nearest its count), else at its first appearance. So the same words highlighted at two places are two
 * highlights, both drawn. Where two overlap, the shorter keeps the overlap (of two the same length, the one listed
 * first), so each piece is one highlight's and one inside another can still be pressed. A highlight left with no piece
 * (not found, or the same words as another) is `missing`: the caller shows it some other way, so it is never lost from
 * sight.
 */

import type { HighlightPlace } from "../../../core";

/** A highlight to place: its id, the words kept, and which appearance of them it is (none: the first). */
export interface Quote {
  readonly id: string;
  readonly quote: string;
  readonly place?: HighlightPlace;
}

/**
 * How much of the text either side of the words a place keeps: enough to tell two appearances apart, little enough to
 * survive a nearby edit.
 */
const AROUND = 24;

/**
 * A marked piece of one leaf: `[from, to)` in the leaf, the highlight it shows, and whether it is that highlight's
 * first and last piece.
 */
export interface Piece {
  readonly from: number;
  readonly to: number;
  readonly id: string;
  readonly first: boolean;
  readonly last: boolean;
}

/** A leaf that stands for something drawn, not text: nothing is matched through it. */
export const UNMATCHED = "￼";

/**
 * The text with each whitespace run as one space, and for each character of each leaf, where it is in that text (-1:
 * before any).
 */
function flatten(leaves: readonly string[]): { flat: string; at: number[][] } {
  let flat = "";
  const at: number[][] = leaves.map((leaf) =>
    [...leaf].map((ch) => {
      if (!/\s/.test(ch)) return (flat += ch).length - 1;
      if (flat !== "" && !flat.endsWith(" ")) flat += " ";
      return flat === "" ? -1 : flat.length - 1;
    }),
  );
  return { flat, at };
}

const wordsOf = (quote: string) => quote.replace(/\s+/g, " ").trim();

/** Where each appearance of `words` starts in `flat`, overlapping ones too. */
function appearances(flat: string, words: string): number[] {
  const out: number[] = [];
  if (words === "") return out;
  for (let k = flat.indexOf(words); k >= 0; k = flat.indexOf(words, k + 1)) out.push(k);
  return out;
}

/** How many characters `a` and `b` share at their ends (`fromEnd`) or starts. */
function shared(a: string, b: string, fromEnd: boolean): number {
  let n = 0;
  while (n < a.length && n < b.length && (fromEnd ? a[a.length - 1 - n] === b[b.length - 1 - n] : a[n] === b[n])) n++;
  return n;
}

/**
 * Where in `flat` the words of a quote start: the appearance its place says, or the first; -1 if they appear nowhere.
 */
function startOf(flat: string, words: string, place: HighlightPlace | undefined): number {
  const all = appearances(flat, words);
  const [firstAt] = all;
  if (firstAt === undefined) return -1;
  if (!place) return firstAt;
  let best = 0;
  let bestAt = firstAt;
  let bestFit = -1;
  all.forEach((k, i) => {
    const fit =
      shared(place.before, flat.slice(Math.max(0, k - place.before.length), k), true) +
      shared(place.after, flat.slice(k + words.length, k + words.length + place.after.length), false);
    if (fit > bestFit || (fit === bestFit && Math.abs(i - place.n) < Math.abs(best - place.n)))
      [best, bestAt, bestFit] = [i, k, fit];
  });
  return bestAt;
}

/**
 * Which appearance of `quote` in the text words selected from `start` (a leaf and an offset in it) are: the one
 * starting nearest there, as a place to keep with the highlight. Null if the words do not appear in the text.
 */
export function placeAt(
  leaves: readonly string[],
  start: { readonly leaf: number; readonly offset: number },
  quote: string,
): HighlightPlace | null {
  const { flat } = flatten(leaves);
  const words = wordsOf(quote);
  const all = appearances(flat, words);
  const [firstAt] = all;
  if (firstAt === undefined) return null;
  // The text is read in order, so the text before the start is the start of the text.
  const from = flatten([...leaves.slice(0, start.leaf), (leaves[start.leaf] ?? "").slice(0, start.offset)]).flat.length;
  let n = 0;
  let k = firstAt;
  all.forEach((at, i) => {
    if (Math.abs(at - from) < Math.abs(k - from)) [n, k] = [i, at];
  });
  return {
    n,
    before: flat.slice(Math.max(0, k - AROUND), k),
    after: flat.slice(k + words.length, k + words.length + AROUND),
  };
}

/** The pieces each leaf has marked (one list per leaf, in order), and the highlights found nowhere. */
export function placeQuotes(
  leaves: readonly string[],
  quotes: readonly Quote[],
): { pieces: Piece[][]; missing: string[] } {
  const { flat, at } = flatten(leaves);
  const owner: (string | null)[] = Array.from({ length: flat.length }, () => null);
  const words = quotes.map((q) => ({ id: q.id, words: wordsOf(q.quote), place: q.place }));
  // Shortest first (a stable sort keeps the caller's order between equals), so the shorter takes what they share.
  for (const q of [...words].sort((a, b) => a.words.length - b.words.length)) {
    const start = startOf(flat, q.words, q.place);
    if (start >= 0) for (let k = start; k < start + q.words.length; k++) owner[k] ??= q.id;
  }
  const pieces: { from: number; to: number; id: string; first: boolean; last: boolean }[][] = leaves.map((leaf, i) => {
    const out: { from: number; to: number; id: string; first: boolean; last: boolean }[] = [];
    let offset = 0;
    [...leaf].forEach((ch, j) => {
      const k = at[i]?.[j] ?? -1;
      const id = k < 0 ? null : (owner[k] ?? null);
      const before = out[out.length - 1];
      if (id !== null && before?.id === id && before.to === offset) before.to = offset + ch.length;
      else if (id !== null) out.push({ from: offset, to: offset + ch.length, id, first: false, last: false });
      offset += ch.length;
    });
    return out;
  });
  const all = pieces.flat();
  const shown = new Set<string>();
  for (const p of all) {
    if (shown.has(p.id)) continue;
    shown.add(p.id);
    p.first = true;
  }
  for (const p of all.reverse()) if (shown.delete(p.id)) p.last = true;
  return { pieces, missing: quotes.map((q) => q.id).filter((id) => !all.some((p) => p.id === id)) };
}

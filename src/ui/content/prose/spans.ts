/**
 * Where the learner's highlights fall in a piece of text, as pieces of its leaves (its runs of plain text, in
 * reading order), so each piece can be drawn marked and say which highlight it is.
 *
 * Hides how a quote is found: it is what the learner selected, with its whitespace run together, so it is matched
 * over the whole text with whitespace runs counted as one space. It may cross bold words, inline code and the break
 * between two blocks (the caller gives a leaf of whitespace for each break); a leaf that is drawn rather than text
 * (a formula) is given as `UNMATCHED` and no quote matches through it. Each quote is found once, at its first place.
 * Where two overlap, the shorter keeps the overlap (of two the same length, the one listed first), so each piece is
 * one highlight's and one inside another can still be pressed. A highlight left with no piece (not found, or the
 * same words as another) is `missing`: the caller shows it some other way, so it is never lost from sight.
 */

/** A highlight to place: its id and the words kept. */
export interface Quote {
  readonly id: string;
  readonly quote: string;
}

/** A marked piece of one leaf: `[from, to)` in the leaf, the highlight it shows, and whether it is that highlight's first and last piece. */
export interface Piece {
  readonly from: number;
  readonly to: number;
  readonly id: string;
  readonly first: boolean;
  readonly last: boolean;
}

/** A leaf that stands for something drawn, not text: nothing is matched through it. */
export const UNMATCHED = "￼";

/** The pieces each leaf has marked (one list per leaf, in order), and the highlights found nowhere. */
export function placeQuotes(leaves: readonly string[], quotes: readonly Quote[]): { pieces: Piece[][]; missing: string[] } {
  // The text with each whitespace run as one space, and for each character of each leaf, where it is in that text (-1: before any).
  let flat = "";
  const at: number[][] = leaves.map((leaf) =>
    [...leaf].map((ch) => {
      if (!/\s/.test(ch)) return (flat += ch).length - 1;
      if (flat !== "" && !flat.endsWith(" ")) flat += " ";
      return flat === "" ? -1 : flat.length - 1;
    }),
  );
  const owner: (string | null)[] = Array.from({ length: flat.length }, () => null);
  const words = quotes.map((q) => ({ id: q.id, words: q.quote.replace(/\s+/g, " ").trim() }));
  // Shortest first (a stable sort keeps the caller's order between equals), so the shorter takes what they share.
  for (const q of [...words].sort((a, b) => a.words.length - b.words.length)) {
    const start = q.words === "" ? -1 : flat.indexOf(q.words);
    if (start >= 0) for (let k = start; k < start + q.words.length; k++) owner[k] ??= q.id;
  }
  const pieces: { from: number; to: number; id: string; first: boolean; last: boolean }[][] = leaves.map((leaf, i) => {
    const out: { from: number; to: number; id: string; first: boolean; last: boolean }[] = [];
    let offset = 0;
    [...leaf].forEach((ch, j) => {
      const k = at[i]![j]!;
      const id = k < 0 ? null : owner[k]!;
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

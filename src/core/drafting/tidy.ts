/**
 * A name the learner typed, tidied by the model that drafts it: the same name with its spelling, capitals and spacing
 * fixed ("photosinthesis basic's" → "Photosynthesis basics"), never reworded. The reply that drafts an added idea's key
 * points, or an added area's ideas, carries the tidied name; this module is what the model is told (`TIDY_RULE`) and
 * the check that the reply kept to it (`tidied`).
 *
 * Hides: what "the same name" means in code. Two names are the same name when, lower-cased, they are equal but for
 * spacing, hyphens and apostrophes; or when they have as many words and each word is within a few typing slips of its
 * pair (an edit, a missing or extra letter, two letters swapped: at most 1 for a word of 3 to 5 letters, 2 for 6 to 9,
 * 3 for longer; a word of 1 or 2 letters, a number for one, must stay as it was). A new word, a dropped one, another
 * word in a word's place, or a translation is not a tidy, and the learner's name is kept.
 *
 * What a caller may rely on: `tidied` is pure and never throws; it answers a name only when it differs from the
 * learner's (as cleaned) and is the same name by the test above, so null always means "keep the learner's".
 */
import { line } from "./text";

/** What every prompt that tidies a name tells the model (one place, so the rule and the check above stay one). */
export const TIDY_RULE = `the learner's name with only its spelling, capitals and spacing fixed: never reworded, \
shortened, lengthened or translated, and no word added, dropped or swapped for another. Write it as a title: a capital \
first letter, the rest as the words are normally written. If nothing needs fixing, give it exactly as the learner \
wrote it`;

/**
 * The tidied name the reply gave, if it is the learner's name tidied and not the same text; null: keep the learner's.
 */
export function tidied(learner: string, reply: unknown, max: number): string | null {
  const mine = line(learner, max);
  const theirs = line(reply, max);
  if (theirs === "" || theirs === mine) return null;
  return sameName(mine, theirs) ? theirs : null;
}

const loose = (name: string) => name.toLowerCase().replace(/[\s\-‐‑–'’‘]/g, "");
const words = (name: string) =>
  name
    .toLowerCase()
    .split(" ")
    .filter((w) => w !== "");

function sameName(a: string, b: string): boolean {
  if (loose(a) === loose(b)) return true;
  const as = words(a);
  const bs = words(b);
  return (
    as.length === bs.length &&
    as.every((w, i) => {
      const other = bs[i] ?? "";
      return slips(w, other) <= allowed(w, other);
    })
  );
}

/** How many slips a word may have, by the longer of the two. */
function allowed(a: string, b: string): number {
  const n = Math.max([...a].length, [...b].length);
  return n <= 2 || /^\d+$/.test(a) ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : 3;
}

/** Edits, insertions, deletions and swaps of two neighbours (optimal string alignment), by code point. */
function slips(x: string, y: string): number {
  const a = [...x];
  const b = [...y];
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  const cell = (i: number, j: number) => d[i]?.[j] ?? 0;
  for (const [i, row] of d.entries()) {
    if (i === 0) continue;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(cell(i - 1, j) + 1, cell(i, j - 1) + 1, cell(i - 1, j - 1) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        best = Math.min(best, cell(i - 2, j - 2) + 1);
      row[j] = best;
    }
  }
  return cell(a.length, b.length);
}

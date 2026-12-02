/**
 * Finding a sentence in a lesson loosely: case, spacing, punctuation and Markdown ignored, and a few changed words
 * tolerated. Hides how words are split and how near is near enough.
 */

const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[`*_~#>]/g, " ")
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/** The share of a sentence's words that must be found near each other to count as "in" the lesson. */
const LOOSE = 0.8;
const LOOSE_MIN_WORDS = 4;

/** The same words in order, or (four words or more) four in five of them in one stretch about its length. */
export function appearsIn(quoted: string, text: string): boolean {
  const need = wordsOf(quoted);
  if (need.length === 0) return false;
  const have = wordsOf(text);
  const joined = ` ${have.join(" ")} `;
  if (joined.includes(` ${need.join(" ")} `)) return true;
  const wanted = new Set(need);
  if (need.length < LOOSE_MIN_WORDS) return false;
  const span = Math.ceil(need.length * 1.5) + 2;
  for (let from = 0; from < have.length; from++) {
    const near = new Set(have.slice(from, from + span));
    let hit = 0;
    for (const w of wanted) if (near.has(w)) hit++;
    if (hit / wanted.size >= LOOSE) return true;
  }
  return false;
}

export const wordKey = (text: string): string => wordsOf(text).join(" ");

export const sameWords = (a: string, b: string): boolean => wordsOf(a).join(" ") === wordsOf(b).join(" ");

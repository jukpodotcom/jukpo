/**
 * Where inline maths ends, once, for the notes editor and for model-written text.
 *
 * The rules are Pandoc's, which keep prices out of it: an opening `$` is followed by
 * something that is not a space, a closing one is preceded by something that is not,
 * and a single `$` closing is not followed by a digit ("$5 and $6" is text).
 *
 * Hides: those rules. Pure, so the editor's parser and the lessons' share it with no DOM.
 */

const DOLLAR = 36;
const SPACE = new Set([32, 9, 10, 13]);
const isDigit = (c: number) => c >= 48 && c <= 57;

/**
 * Where the inline maths that opens at `pos` (a `$`) ends (the index after its closing delimiter), or -1 if it is not
 * maths. `char(i)` is the character code at `i`, and `end` is where the line or inline run stops.
 */
export function inlineMathEnd(char: (i: number) => number, pos: number, end: number): number {
  if (char(pos) !== DOLLAR) return -1;
  const double = char(pos + 1) === DOLLAR;
  const open = pos + (double ? 2 : 1);
  if (open >= end || SPACE.has(char(open)) || (!double && char(open) === DOLLAR)) return -1;
  for (let at = open; at < end; at++) {
    const c = char(at);
    if (c === 92) {
      at++; // a backslash and what it escapes
      continue;
    }
    if (c !== DOLLAR) continue;
    if (double) {
      if (char(at + 1) !== DOLLAR) continue;
      if (at === open || SPACE.has(char(at - 1))) return -1;
      return at + 2;
    }
    if (SPACE.has(char(at - 1))) return -1;
    if (at + 1 < end && isDigit(char(at + 1))) return -1;
    return at + 1;
  }
  return -1;
}

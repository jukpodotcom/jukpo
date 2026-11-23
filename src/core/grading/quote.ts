/**
 * The quote check: a model that says a learner got a point must show the
 * learner's own words, and this decides whether it did.
 *
 * Hides: how loosely a quote is matched. Case, spacing and punctuation are
 * ignored, and about one typo in eight characters is forgiven, so a model that
 * tidies a quote is not punished and one that invents a phrase is.
 *
 * What a caller may rely on: `quoteHolds` is pure, never throws, and is false
 * for a missing or blank quote. A model's Got it or Mostly whose quote does not
 * hold is read as Partly (evidence.ts), and two such answers to one question
 * retire it as flagged (`quoteFailures`).
 */
import type { AttemptAnswer, Grade, Mark } from "../types";

const squash = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The most of an answer, and of a quote, the check reads: the work grows with both, and a pasted megabyte must not freeze the window. */
const MAX_TEXT_SCANNED = 8000;
const MAX_QUOTE_SCANNED = 600;

/** Whether `quote` is in `text`, loosely. Only the first 8,000 characters of the text are read (the answer box allows fewer). */
export function quoteHolds(text: string, quote: string | undefined): boolean {
  const q = squash((quote ?? "").slice(0, MAX_QUOTE_SCANNED));
  if (q === "") return false;
  const t = squash(text.slice(0, MAX_TEXT_SCANNED));
  if (t.includes(q)) return true;
  const allowed = Math.floor(q.length / 8);
  if (allowed === 0) return false;
  // Approximate substring match (Sellers): the least edits turning `q` into some part of `t`.
  let prev = Array.from({ length: t.length + 1 }, () => 0);
  for (let i = 1; i <= q.length; i++) {
    const row = [i];
    for (let j = 1; j <= t.length; j++) row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (q[i - 1] === t[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev.reduce((least, d) => Math.min(least, d), Infinity) <= allowed;
}

const succeeded = (m: Mark | "untested"): boolean => m === "gotIt" || m === "mostly";

/** What `quoteFailures` needs of an attempt; an `AttemptView` has all of it. */
export interface Quoted {
  readonly answer: AttemptAnswer;
  readonly grades: readonly Grade[];
  readonly cancelled: boolean;
}

/** Whether a model's grade of this answer claims a success it does not quote (a missing quote counts). */
export function failsQuote(a: Quoted): boolean {
  if (a.cancelled || !("text" in a.answer)) return false;
  const text = a.answer.text;
  return a.grades.some((g) => g.by.kind === "model" && Object.values(g.points).some((p) => p !== undefined && succeeded(p.mark) && !quoteHolds(text, p.quote)));
}

/** How many of these answers (to one question) a model's grade claims a success for without quoting it. */
export const quoteFailures = (answers: readonly Quoted[]): number => answers.filter(failsQuote).length;

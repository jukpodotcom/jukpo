/**
 * Evidence: what one answer says about one key point, and whether that is
 * settled. The one place that decides "is this grade confirmed?".
 *
 * Hides how the marks of an answer are combined: a tap is graded by code and
 * is confirmed at once; a typed answer is confirmed only when the learner's
 * mark and the model's agree (same class: Got it or Mostly / Partly / Not
 * yet), and then the lower of the two stands. A model's Got it or Mostly
 * that does not quote the learner's words reads as Partly (the quote check,
 * loose about case, spacing, punctuation and small typos). A key point an
 * answer leaves out ("untested") says nothing.
 *
 * What a caller may rely on: `outcomeOf` never throws and is a pure function
 * of the answer's grades, its text and whether the learner disputed it. Its
 * `mark` is what a level may use (only when `confirmed`); its `timing` is what
 * schedules the point's return, which uses what is known even while a typed
 * answer waits for its model grade or the two disagree (the lower mark).
 */
import type { KeyPointId } from "../ids";
import type { AttemptAnswer, Grade, Mark } from "../types";

/** What `outcomeOf` needs of an answer; an `AttemptView` has all of it. */
export interface Answered {
  readonly form: "tap" | "typed";
  readonly answer: AttemptAnswer;
  readonly grades: readonly Grade[];
  /** The learner said "I did say that": for timing, their own mark stands. */
  readonly disputed: boolean;
}

export interface Outcome {
  /** The mark that counts toward a level: the confirmed one (the lower of the two), else the lowest known. */
  readonly mark: Mark;
  /** Settled: code graded it, or the learner and the model agree. Only a confirmed outcome moves a level. */
  readonly confirmed: boolean;
  /** A typed answer still waiting for a model's grade. */
  readonly pending: boolean;
  /** The mark that times the point's return. */
  readonly timing: Mark;
  /** A stated error: the answer said something wrong about this point. */
  readonly error: boolean;
}

const RANK: Record<Mark, number> = { notYet: 0, partly: 1, mostly: 2, gotIt: 3 };
export const succeeded = (m: Mark): boolean => m === "gotIt" || m === "mostly";
/** The classes two marks must share to agree: Got it and Mostly are one. */
const classOf = (m: Mark): 0 | 1 | 2 => (succeeded(m) ? 2 : m === "partly" ? 1 : 0);
const lower = (a: Mark, b: Mark): Mark => (RANK[a] <= RANK[b] ? a : b);

const squash = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Whether `quote` is in `text`, loosely: case, spacing, punctuation and about one typo in eight characters ignored. */
export function quoted(text: string, quote: string | undefined): boolean {
  const q = squash(quote ?? "");
  if (q === "") return false;
  const t = squash(text);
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
  return Math.min(...prev) <= allowed;
}

/** What the answer says about `point`, or null when it says nothing (no grade names it, or it was left out). */
export function outcomeOf(a: Answered, point: KeyPointId): Outcome | null {
  let code: Mark | null = null;
  let learner: Mark | null = null;
  let model: Mark | null = null;
  let error = false;
  for (const g of a.grades) {
    const p = g.points[point];
    if (!p) continue;
    if (p.error) error = true;
    if (p.mark === "untested") continue;
    if (g.by.kind === "code") code = p.mark;
    else if (g.by.kind === "learner") learner = p.mark;
    else {
      // A later model grade replaces an earlier one; a quote that is not in the answer downgrades it.
      const text = "text" in a.answer ? a.answer.text : "";
      model = succeeded(p.mark) && !quoted(text, p.quote) ? "partly" : p.mark;
    }
  }
  if (code !== null) return { mark: code, confirmed: true, pending: false, timing: code, error };
  if (learner !== null && model !== null) {
    const low = lower(learner, model);
    const agree = classOf(learner) === classOf(model);
    return { mark: low, confirmed: agree, pending: false, timing: a.disputed ? learner : low, error };
  }
  const only = learner ?? model;
  if (only === null) return null;
  return { mark: only, confirmed: false, pending: model === null, timing: only, error };
}

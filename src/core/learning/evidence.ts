/**
 * Evidence: what one answer says about one key point, and whether that is settled. The one place that decides "is this
 * grade confirmed?", "did the answer leave this point out?", "is this quote in the answer?" and whether an "I already
 * know this" run passed.
 *
 * Hides how an answer's marks combine. A tap is graded by code and confirmed at once. A typed answer waits for the
 * model; its mark is then confirmed unless the learner disputed it ("I did say that"), which settles nothing and times
 * the point as Got it. Where the learner marked too, it is confirmed only when both marks agree in class, and the lower
 * stands. A Got it or Mostly with no quote in the answer reads as Partly. The quote check is loose (case, spacing,
 * punctuation, about one typo in eight letters) and bounded in how much it reads.
 *
 * Callers may rely on: everything here is pure and never throws. An outcome's `mark` is what a level may use (only
 * when `confirmed`); its `timing` schedules the return and uses what is known even while a grade is pending.
 */
import type { KeyPointId } from "../ids";
import type { AttemptAnswer, Grade, Mark } from "../types";

/** What a grader reads: the typed text, or the reason given with a pick. */
export const wordsOf = (answer: AttemptAnswer): string =>
  "text" in answer ? answer.text : "reason" in answer ? (answer.reason ?? "") : "";

export const waitsForModel = (a: { readonly answer: AttemptAnswer; readonly grades: readonly Grade[] }): boolean =>
  wordsOf(a.answer).trim() !== "" && !a.grades.some((g) => g.by.kind === "model");

interface Answered {
  readonly form: "tap" | "typed";
  readonly answer: AttemptAnswer;
  readonly grades: readonly Grade[];
  /** The learner said "I did say that" (of this point or the whole answer): for timing, their own mark stands. */
  readonly disputed: boolean;
}

export interface Outcome {
  /** The mark that counts toward a level, but only when `confirmed`. */
  readonly mark: Mark;
  /** Settled: code graded it, the model graded it alone undisputed, or the learner and the model agree. */
  readonly confirmed: boolean;
  readonly pending: boolean;
  readonly timing: Mark;
  /** The answer said something wrong about this point. */
  readonly error: boolean;
}

const RANK: Record<Mark, number> = { notYet: 0, partly: 1, mostly: 2, gotIt: 3 };
export const succeeded = (m: Mark): boolean => m === "gotIt" || m === "mostly";
// Got it and Mostly are one class.
const classOf = (m: Mark): 0 | 1 | 2 => (succeeded(m) ? 2 : m === "partly" ? 1 : 0);
const lower = (a: Mark, b: Mark): Mark => (RANK[a] <= RANK[b] ? a : b);

// ---- the quote check

const MIN_CHARS = 12;
const MIN_WORDS = 3;
const MAX_QUOTE = 400;
const MAX_TEXT = 20_000;

const squash = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const cell = (row: readonly number[], j: number): number => row[j] ?? Infinity;

/** Whether at most `allowed` edits (insert, delete, substitute, swap two neighbours) turn `q` into some part of `w`. */
function within(q: string, w: string, allowed: number): boolean {
  let two = new Array<number>(w.length + 1).fill(0);
  let one = new Array<number>(w.length + 1).fill(0);
  for (let i = 1; i <= q.length; i++) {
    const row = new Array<number>(w.length + 1);
    row[0] = i;
    for (let j = 1; j <= w.length; j++) {
      let d = Math.min(cell(one, j) + 1, cell(row, j - 1) + 1, cell(one, j - 1) + (q[i - 1] === w[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && q[i - 1] === w[j - 2] && q[i - 2] === w[j - 1]) d = Math.min(d, cell(two, j - 2) + 1);
      row[j] = d;
    }
    two = one;
    one = row;
  }
  return Math.min(...one) <= allowed;
}

export function quoted(text: string, quote: string | undefined): boolean {
  let q = squash(quote ?? "");
  const full = squash(text);
  // Too short to show anything, unless it is the whole answer (a line of code).
  if (q.length < MIN_CHARS && q.split(" ").length < MIN_WORDS) return q !== "" && q === full;
  if (full.includes(q)) return true;
  if (q.length > MAX_QUOTE) q = q.slice(0, MAX_QUOTE);
  const t = full.length > MAX_TEXT ? full.slice(0, MAX_TEXT) : full;
  const k = Math.floor(q.length / 8);
  if (k === 0) return false;
  // If at most k edits make the quote, one of k + 1 pieces of it is in the text untouched: look for those only.
  const size = Math.floor(q.length / (k + 1));
  for (let piece = 0; piece <= k; piece++) {
    const from = piece * size;
    const part = q.slice(from, piece === k ? q.length : from + size);
    let found = 0;
    for (let at = t.indexOf(part); at !== -1 && found < 20; at = t.indexOf(part, at + 1), found++) {
      const start = Math.max(0, at - from - k);
      if (within(q, t.slice(start, Math.min(t.length, at - from + q.length + k)), k)) return true;
    }
  }
  return false;
}

// ---- outcomes

// Keyed by grade and point, with the text kept to check it: a re-read repeats no search.
const checked = new WeakMap<Grade, Map<string, { text: string; ok: boolean }>>();
function quotedIn(g: Grade, point: string, text: string, quote: string | undefined): boolean {
  const kept = checked.get(g)?.get(point);
  if (kept && kept.text === text) return kept.ok;
  const ok = quoted(text, quote);
  const mine = checked.get(g) ?? new Map();
  mine.set(point, { text, ok });
  checked.set(g, mine);
  return ok;
}

export interface ModelReading {
  readonly grade: Grade;
  /** Its mark, except a Got it or Mostly whose quote is not in the answer, which reads as Partly. */
  readonly mark: Mark;
  readonly quoteOk: boolean;
}

/** The latest model grade that marks `point` (an "untested" one replaces none); null if no model has marked it. */
export function modelReading(a: Pick<Answered, "answer" | "grades">, point: KeyPointId): ModelReading | null {
  const grade = a.grades.findLast(
    (g) => g.by.kind === "model" && g.points[point] !== undefined && g.points[point].mark !== "untested",
  );
  const p = grade?.points[point];
  if (!grade || !p || p.mark === "untested") return null;
  const quoteOk = p.quote !== undefined && p.quote !== "" && quotedIn(grade, point, wordsOf(a.answer), p.quote);
  return { grade, mark: succeeded(p.mark) && !quoteOk ? "partly" : p.mark, quoteOk };
}

/**
 * Whether the learner may say "I did say that" of `point`: the grader has read it and holds something against them
 * (alone, or by disagreeing with their own mark); never once disputed.
 */
export function disputable(a: Answered, point: KeyPointId): boolean {
  const reading = modelReading(a, point);
  if (a.disputed || !reading) return false;
  const learner = a.grades.findLast(
    (g) => g.by.kind === "learner" && g.points[point] !== undefined && g.points[point].mark !== "untested",
  )?.points[point]?.mark;
  return learner === undefined || learner === "untested"
    ? !succeeded(reading.mark)
    : classOf(learner) !== classOf(reading.mark);
}

/** The outcome is null while no grade names the point; `leftOut` is true when every grade leaves it out. */
export function readAnswer(a: Answered, point: KeyPointId): { outcome: Outcome | null; leftOut: boolean } {
  let code: Mark | null = null;
  let learner: Mark | null = null;
  const model = modelReading(a, point)?.mark ?? null;
  let modelSilent = false;
  let error = false;
  let skipped = false;
  const text = wordsOf(a.answer);
  const reasoned = "options" in a.answer && text !== "";
  for (const g of a.grades) {
    const p = g.points[point];
    if (!p) continue;
    if (p.error) error = true;
    if (p.mark === "untested") {
      skipped = true;
      if (g.by.kind === "model") modelSilent = true;
    } else if (g.by.kind === "code") code = p.mark;
    else if (g.by.kind === "learner") learner = p.mark;
    // A later "untested" from the model silences its standing reading (`modelReading`).
    else modelSilent = false;
  }
  const outcome = ((): Outcome | null => {
    if (code !== null) {
      // A right pick with no reason read may have been a guess: it is pending until the grader reads the reason (which
      // can only lower it). Meanwhile the pick times the point but counts toward no level.
      if (reasoned && model === null && !modelSilent)
        return { mark: code, confirmed: false, pending: true, timing: code, error };
      const mark = reasoned && model !== null ? lower(code, model) : code;
      return { mark, confirmed: true, pending: false, timing: mark, error };
    }
    if (learner !== null && model !== null) {
      const low = lower(learner, model);
      return {
        mark: low,
        confirmed: classOf(learner) === classOf(model),
        pending: false,
        timing: a.disputed ? learner : low,
        error,
      };
    }
    if (model !== null && learner === null)
      return a.disputed
        ? { mark: model, confirmed: false, pending: false, timing: "gotIt", error }
        : { mark: model, confirmed: true, pending: false, timing: model, error };
    const only = learner ?? model;
    if (only === null) return null;
    return { mark: only, confirmed: false, pending: model === null && !modelSilent, timing: only, error };
  })();
  return { outcome, leftOut: outcome === null && skipped };
}

/** Whether a model's latest grade credits some key point (Got it or Mostly) with words the answer does not hold. */
export function creditedWithoutQuote(a: Pick<Answered, "answer" | "grades">): boolean {
  const text = wordsOf(a.answer);
  if (text === "") return false;
  const latest = new Map<string, { g: Grade; mark: Mark; quote: string | undefined }>();
  for (const g of a.grades) {
    if (g.by.kind !== "model") continue;
    for (const [point, p] of Object.entries(g.points)) {
      if (!p) continue;
      if (p.mark === "untested") latest.delete(point);
      else latest.set(point, { g, mark: p.mark, quote: p.quote });
    }
  }
  return [...latest].some(([point, l]) => succeeded(l.mark) && !quotedIn(l.g, point, text, l.quote));
}

// ---- "I already know this"

export interface RunAnswer {
  readonly transfer: boolean;
  readonly cancelled: boolean;
  readonly frozen: boolean;
  readonly guessing: boolean;
  /** Its question was answered before, at any time: it is then practice, not recall. */
  readonly seenBefore: boolean;
  readonly outcomes: ReadonlyMap<KeyPointId, Outcome | null>;
}

/**
 * A run passes when every key point and a transfer case were answered right and confirmed. Only a question never
 * answered before counts, however long ago (unlike the bank's `seenDays` window), so a failed run cannot be passed by
 * retaking it.
 */
export function passedRun(run: readonly RunAnswer[], points: readonly KeyPointId[]): boolean {
  const counting = (a: RunAnswer) => !a.cancelled && !a.frozen && !a.guessing && !a.seenBefore;
  const ok = (o: Outcome | null | undefined) => o !== null && o !== undefined && o.confirmed && succeeded(o.mark);
  const all = (a: RunAnswer) => counting(a) && [...a.outcomes.values()].every(ok);
  const covered = points.length > 0 && points.every((k) => run.some((a) => counting(a) && ok(a.outcomes.get(k))));
  return covered && run.some((a) => a.transfer && all(a));
}

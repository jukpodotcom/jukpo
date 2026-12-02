/**
 * Evidence: what one answer says about one key point, and whether that is
 * settled. The one place that decides "is this grade confirmed?", "did the
 * answer leave this point out?" and "is this quote in the answer?", and
 * whether an "I already know this" run passed.
 *
 * Hides how the marks of an answer are combined: a tap is graded by code and
 * is confirmed at once. A typed answer is graded by the model first: with no
 * learner mark, the model's mark (after the quote check) is confirmed, whatever
 * it is, unless the learner disputed it ("I did say that"): then nothing is
 * confirmed and the point is timed as Got it, the learner's claim. Where the
 * learner marked it too (the self-marking used when no model could grade, and
 * every answer before model-first grading), it is confirmed only when the
 * learner's mark and the model's agree (same class: Got it or Mostly / Partly /
 * Not yet), and then the lower of the two stands. A model's Got it or Mostly
 * that does not quote the learner's words reads as Partly (the quote check).
 * A model that says "untested" about a point the learner marked leaves the
 * learner's mark unconfirmed, and final: nothing waits for a grade that will
 * not come. A point every grade leaves out is left out: not an attempt at it.
 * A typed answer no one has graded yet has no outcome: it is pending (the model
 * is still to read it), and nothing times the point until a grade lands.
 *
 * The quote check is loose about case, spacing, punctuation and about one typo
 * in eight letters (a swap of two letters is one typo). It refuses a quote of
 * fewer than 3 words and under 12 characters unless it is the whole answer (a
 * short answer, such as one line of code, is quoted whole), and is bounded: the quote is cut
 * at 400 characters, and the fuzzy search reads at most 20,000 characters of the
 * answer and verifies only where a piece of the quote is found exactly.
 *
 * What a caller may rely on: everything here is pure and never throws. An
 * outcome's `mark` is what a level may use (only when `confirmed`); its
 * `timing` is what schedules the point's return, which uses what is known even
 * while a typed answer waits for its model grade or the two disagree.
 */
import type { KeyPointId } from "../ids";
import type { AttemptAnswer, Grade, Mark } from "../types";

/** The words a grader reads in an answer: what was typed, or the reason given with a pick; "" if there are none. */
export const wordsOf = (answer: AttemptAnswer): string =>
  "text" in answer ? answer.text : "reason" in answer ? (answer.reason ?? "") : "";

/**
 * Whether an answer has words a model is still to read: typed (or a pick's reason) and no model grade yet. Its outcome
 * is pending, or none yet.
 */
export const waitsForModel = (a: { readonly answer: AttemptAnswer; readonly grades: readonly Grade[] }): boolean =>
  wordsOf(a.answer).trim() !== "" && !a.grades.some((g) => g.by.kind === "model");

/** What `readAnswer` needs of an answer. */
interface Answered {
  readonly form: "tap" | "typed";
  readonly answer: AttemptAnswer;
  readonly grades: readonly Grade[];
  /**
   * The learner said "I did say that" (of this point, or of the whole answer): for timing, their own mark (or claim)
   * stands.
   */
  readonly disputed: boolean;
}

export interface Outcome {
  /** The mark that counts toward a level: the confirmed one (the lower of the two), else the lowest known. */
  readonly mark: Mark;
  /**
   * Settled: code graded it, the model graded it alone and it was not disputed, or the learner and the model agree.
   * Only a confirmed outcome moves a level.
   */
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

/** The least edits (insert, delete, substitute, swap two neighbours) turning `q` into some part of `w`. */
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

/** Whether `quote` is in `text`, loosely (see the module's opening). */
export function quoted(text: string, quote: string | undefined): boolean {
  let q = squash(quote ?? "");
  const full = squash(text);
  // Too short to show anything, unless it is the whole answer: a short answer (a line of code) is all the evidence
  // there is.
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

/**
 * Quote-check results, by the grade (one per event) and the point: the answer's text is part of the key, so a re-read
 * repeats no search.
 */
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

/** The model's reading of a key point that stands, and what it counts as. */
export interface ModelReading {
  /** The model grade it comes from: what its quote, its words and its summary are read from. */
  readonly grade: Grade;
  /**
   * What it counts as: its mark, except a Got it or Mostly whose quote is not in the answer, which reads as Partly (the
   * quote check).
   */
  readonly mark: Mark;
  /** Its quote is in the learner's words. */
  readonly quoteOk: boolean;
}

/**
 * The model's reading of `point` that stands, the one place that says which: its latest grade that marks the point (a
 * later one replaces an earlier; one that says "untested" replaces none). Null if no model has marked it. What an
 * outcome is made from, and what feedback shows.
 */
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
 * Whether the learner may say "I did say that" of `point`, the one reading of it: once the grader has read the point,
 * when something is held against them, by the grader alone (its reading, the quote check applied, is not Got it or
 * Mostly) or where their own mark and the grader's reading disagree (so neither is confirmed); never once disputed.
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

/**
 * What the answer says about `point`: its outcome (null while no grade names it) and whether every grade leaves it out.
 */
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
    // The model's mark is its standing reading (`modelReading`); one that says "untested" since leaves the point
    // silent.
    else modelSilent = false;
  }
  const outcome = ((): Outcome | null => {
    if (code !== null) {
      // A choice that also gave a reason: the pick is checked by code, but a right pick with no reason for it was a
      // guess, so it is not settled until the grader has read the reason (which can only lower it). Till then it is
      // pending: its timing is the pick's, so the point is scheduled, but it counts toward no level. With no grader
      // ever, the pick stands for timing and is never confirmed.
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
    // Graded by the model first, with no mark of the learner's: the model's stands, unless the learner disputed it,
    // which settles nothing and times the point by their claim that they said it.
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

/**
 * Whether the answer's latest model grade of some key point credits it (Got it or Mostly) with words the answer does
 * not hold. A question this happens on twice is flagged.
 */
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

/**
 * One answer of a run: what it says of each key point, and the facts that decide whether it may count toward passing.
 */
export interface RunAnswer {
  readonly transfer: boolean;
  readonly cancelled: boolean;
  readonly frozen: boolean;
  readonly guessing: boolean;
  /**
   * Its question was answered before this answer, at any time (in this run or any earlier): what it says is then
   * practice, not recall.
   */
  readonly seenBefore: boolean;
  readonly outcomes: ReadonlyMap<KeyPointId, Outcome | null>;
}

/**
 * A run passes when every key point of the idea, and a transfer case, were answered right and confirmed. Only a
 * cold-quality answer counts toward that: its question never answered before (however long ago: unlike the bank's
 * "unseen", which is a window of `seenDays`), not guessed, cancelled or frozen. So a failed run, which showed its
 * answers, cannot be passed by taking it again on the same questions.
 */
export function passedRun(run: readonly RunAnswer[], points: readonly KeyPointId[]): boolean {
  const counting = (a: RunAnswer) => !a.cancelled && !a.frozen && !a.guessing && !a.seenBefore;
  const ok = (o: Outcome | null | undefined) => o !== null && o !== undefined && o.confirmed && succeeded(o.mark);
  const all = (a: RunAnswer) => counting(a) && [...a.outcomes.values()].every(ok);
  const covered = points.length > 0 && points.every((k) => run.some((a) => counting(a) && ok(a.outcomes.get(k))));
  return covered && run.some((a) => a.transfer && all(a));
}

/**
 * Practice: what to ask next on an idea and when a round ends, for free study,
 * a sitting's question and "I already know this". Pure and synchronous, the
 * counterpart of reading.ts: study.ts says what the record and the round say
 * (`PracticeAt`, a `Tally`), this says what comes next (`Asked`, `Tally`,
 * `KnowRun`, `KnowNext`, `RunResult`), and study.ts draws it and writes what
 * an answer counts for.
 *
 * Hides:
 * - which points are asked: a sitting's own, else the idea's ready points
 *   (most at risk first), else every point; the most at risk point decides
 *   whether the answer must be typed or is the transfer case it is owed;
 * - that a question asked once in a session is not asked again in it, a
 *   sitting's re-ask is never the question the point was last answered with,
 *   and its recall after a lesson is never one of the lesson's card checks;
 * - when a round ends: the bank has nothing left this session has not asked
 *   (and how many it holds that it has not, which grows as the top-up lands),
 *   or the misses in a row the rules stop free study after;
 * - what "I already know this" asks (a question for each key point, then one
 *   unseen transfer case, without which it asks nothing) and how its run ends
 *   (passed when the idea is Holding or Mastered, still read while one of its
 *   answers waits for the model, else missed at the first key point it missed).
 *
 * What a caller may rely on:
 * - the same arguments give the same answer; nothing here reads the record or
 *   the clock, writes, waits, or keeps anything between calls;
 * - `ask` never gives a question in `asked`, and says `nothing` only while
 *   `asked` is empty (nothing is written or due yet), `end` after that.
 */
import type { EventId, KeyPointId, QuestionId } from "../ids";
import type { SpaceLearning } from "../learning";
import { nextQuestion, type Choice } from "../learning/bank";
import { succeeded, waitsForModel } from "../learning/evidence";
import type { Rules } from "../learning/rules";
import type { IdeaView } from "../record/replay";
import type { Question } from "../types";

/** What practice is told: the idea as the record has it, how the Space stands, and what this session has asked. */
export interface PracticeAt {
  readonly view: Pick<IdeaView, "id" | "keyPoints">;
  readonly learning: Pick<SpaceLearning, "ideas" | "ready">;
  readonly rules: Rules;
  readonly now: number;
  /** Every question this session has put to the learner. */
  readonly asked: ReadonlySet<QuestionId>;
  /** A sitting's question: the points it names and its reason it is practice. Null in free study. */
  readonly sit: { readonly points: readonly KeyPointId[]; readonly practice?: "reAsk" | "inLesson" } | null;
}

/** What to put to the learner next. */
export type Asked =
  | { readonly to: "question"; readonly question: Question }
  /** This session has asked nothing and has nothing to ask: nothing is written or due yet. */
  | { readonly to: "nothing" }
  /** The round has asked all it has; `fresh` is how many not yet asked the bank holds now (0: more are being written). */
  | { readonly to: "end"; readonly fresh: number };

/** A round's answers so far: how many, how many right, the misses in a row, and whether they end free study (Next stops kindly). */
export interface Tally {
  readonly answered: number;
  readonly right: number;
  readonly misses: number;
  readonly stop: boolean;
}

/** "I already know this": the run's questions, or a wait while its unseen case is written. */
export type KnowRun = { readonly to: "run"; readonly questions: readonly Question[] } | { readonly to: "wait" };

/** Next in a run: its next question, or its end. */
export type KnowNext = { readonly to: "question"; readonly index: number; readonly question: Question } | { readonly to: "end" };

/** How a run that is over stands. `missed`: the first key point it missed, where the lesson opens. */
export type RunResult = { readonly result: "passed" } | { readonly result: "reading" } | { readonly result: "missed"; readonly missed: KeyPointId | null };

/** A round not yet begun. */
export const NEW_TALLY: Tally = { answered: 0, right: 0, misses: 0, stop: false };

/** The points to ask about now, and what the most at risk of them asks of the question. */
function pointsToAsk(at: Pick<PracticeAt, "view" | "learning" | "sit">): { points: KeyPointId[]; choice: Choice } {
  const standing = at.learning.ideas.get(at.view.id);
  const ready = at.learning.ready.filter((x) => x.idea === at.view.id).map((x) => x.point);
  // A sitting names the points; free study asks the ready ones, else all.
  const points = at.sit ? [...at.sit.points] : ready.length > 0 ? ready : at.view.keyPoints.map((k) => k.id);
  // The most at risk point decides (`ready` is in that order): its forced typed answer, or the transfer case its idea is owed.
  const first = standing?.points.find((p) => p.id === points[0]);
  const choice: { typed?: boolean; transfer?: boolean } = {};
  const isReady = points[0] !== undefined && ready.includes(points[0]);
  if (isReady && first?.needsTyped) choice.typed = true;
  if (isReady && first?.needsTransfer) choice.transfer = true;
  return { points, choice };
}

/** How many questions the bank holds now for these points that this session has not asked. */
export function fresh(at: PracticeAt): number {
  const { points, choice } = pointsToAsk(at);
  const exclude = [...at.asked];
  let count = 0;
  for (let q = nextQuestion(at.view, points, at.now, at.rules, { ...choice, exclude }); q; q = nextQuestion(at.view, points, at.now, at.rules, { ...choice, exclude })) {
    exclude.push(q.id);
    count++;
  }
  return count;
}

/** The next question, or why there is none. */
export function ask(at: PracticeAt): Asked {
  const { points, choice } = pointsToAsk(at);
  const exclude = [...at.asked];
  // Asked again: in a new form, so not the question the point was last answered with.
  if (at.sit?.practice === "reAsk") {
    const last = at.view.keyPoints.find((k) => k.id === points[0])?.evidence.filter((a) => !a.cancelled).at(-1);
    if (last) exclude.push(last.question);
  }
  // Recalled right after the lesson: in a form other than the checks its cards just asked.
  if (at.sit?.practice === "inLesson") {
    for (const k of at.view.keyPoints) for (const q of k.bank) if (q.card !== undefined) exclude.push(q.id);
  }
  // Never a question this session already asked: when the bank is used up the round ends (the top-up is written meanwhile).
  const question = nextQuestion(at.view, points, at.now, at.rules, { ...choice, exclude });
  if (question) return { to: "question", question };
  return at.asked.size === 0 ? { to: "nothing" } : { to: "end", fresh: fresh(at) };
}

/**
 * The tally after an answer, right or not: the rules' misses in a row stop free study. `null`: not known yet (a typed
 * answer the model is still to read): it is counted as answered, neither right nor a miss.
 */
export function tally(t: Tally, right: boolean | null, rules: Rules): Tally {
  const misses = right === null ? t.misses : right ? 0 : t.misses + 1;
  return { answered: t.answered + 1, right: t.right + (right ? 1 : 0), misses, stop: misses >= rules.stopAfterMisses };
}

/** "I already know this": a question for each key point (a tap where there is one, so it is settled at once) and one unseen transfer case. */
export function knowRun(view: Pick<IdeaView, "keyPoints">, rules: Rules, now: number): KnowRun {
  const questions: Question[] = [];
  for (const k of view.keyPoints) {
    const q = nextQuestion(view, [k.id], now, rules, { exclude: questions.map((x) => x.id) });
    if (q) questions.push(q);
  }
  const transfer = view.keyPoints.map((k) => nextQuestion(view, [k.id], now, rules, { transfer: true })).find((q) => q !== null) ?? null;
  // A run with no unseen case could never be passed: right after the lesson is written, the rest of the bank (the unseen
  // cases with it) is still being written.
  if (!transfer) return { to: "wait" };
  return { to: "run", questions: [...questions, transfer] };
}

/** Next on question `index` of a run. */
export function knowNext(questions: readonly Question[], index: number): KnowNext {
  const question = questions[index + 1];
  return question ? { to: "question", index: index + 1, question } : { to: "end" };
}

/** A run that is over, as the record has its answers (`attempts`, in the order given) now. */
export function runResult(view: Pick<IdeaView, "id" | "keyPoints">, learning: Pick<SpaceLearning, "ideas">, attempts: readonly EventId[]): RunResult {
  const level = learning.ideas.get(view.id)?.level;
  if (level === "holding" || level === "mastered") return { result: "passed" };
  if (view.keyPoints.some((k) => k.evidence.some((a) => attempts.includes(a.id) && (a.outcome?.pending || (a.outcome === null && waitsForModel(a)))))) return { result: "reading" };
  // Not passed: the run's answers count as any others do, and the lesson opens at the first key point the run missed.
  let first: KeyPointId | null = null;
  for (const id of attempts) {
    for (const k of view.keyPoints) {
      const e = k.evidence.find((a) => a.id === id);
      if (e?.outcome && !succeeded(e.outcome.mark) && first === null) first = k.id;
    }
    if (first) break;
  }
  return { result: "missed", missed: first ?? view.keyPoints[0]?.id ?? null };
}

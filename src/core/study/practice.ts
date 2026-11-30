/**
 * Practice: what to ask next on an idea, and when to offer the lesson again, for free study,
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
 * - that a round never runs out: a question not yet asked this session comes
 *   first (so what the top-up brings is taken as it lands), and once the bank
 *   has all been asked the round goes round it again, the question asked
 *   longest ago first, never the one just asked while another can be; a
 *   sitting's re-ask is never the question the point was last answered with;
 * - that misses in a row (`lessonOfferMisses`) offer the lesson again, never
 *   end anything: "Keep practising" goes on, and the offer comes back only
 *   after as many misses again;
 * - what "I already know this" asks (a question for each key point, then one
 *   unseen transfer case, without which it asks nothing) and how its run ends
 *   (passed when the idea is Holding or Mastered, still read while one of its
 *   answers waits for the model, else missed at the first key point it missed).
 *
 * What a caller may rely on:
 * - the same arguments give the same answer; nothing here reads the record or
 *   the clock, writes, waits, or keeps anything between calls;
 * - `ask` says `nothing` only when the points have no question to give at all
 *   (nothing is written or due yet); otherwise it gives one, `again` when it was
 *   asked before in this session. A round ends only when the learner leaves.
 */
import type { EventId, KeyPointId, QuestionId } from "../ids";
import type { SpaceLearning } from "../learning";
import { nextQuestion, type Choice } from "../learning/bank";
import { succeeded, waitsForModel } from "../learning/evidence";
import { levelGroup } from "../learning/levels";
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
  readonly sit: { readonly points: readonly KeyPointId[]; readonly practice?: "reAsk" } | null;
}

/** What to put to the learner next. */
type Asked =
  /** `again`: it was asked before in this session (the bank has all been asked; the top-up is worth asking for). */
  | { readonly to: "question"; readonly question: Question; readonly again: boolean }
  /** There is no question to give: nothing is written or due yet. */
  | { readonly to: "nothing" };

/** A round's answers so far: how many, how many right, the misses in a row, and whether they offer the lesson again (at Next). */
export interface Tally {
  readonly answered: number;
  readonly right: number;
  readonly misses: number;
  readonly offer: boolean;
}

/** "I already know this": the run's questions, or a wait while its unseen case is written. */
type KnowRun = { readonly to: "run"; readonly questions: readonly Question[] } | { readonly to: "wait" };

/** Next in a run: its next question, or its end. */
type KnowNext = { readonly to: "question"; readonly index: number; readonly question: Question } | { readonly to: "end" };

/** How a run that is over stands. `missed`: the first key point it missed, where the lesson opens. */
type RunResult = { readonly result: "passed" } | { readonly result: "reading" } | { readonly result: "missed"; readonly missed: KeyPointId | null };

/** A round not yet begun. */
export const NEW_TALLY: Tally = { answered: 0, right: 0, misses: 0, offer: false };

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

/** The next question, or why there is none. */
export function ask(at: PracticeAt): Asked {
  const { points, choice } = pointsToAsk(at);
  // Never asked here, whatever the round: the question the point was last answered with, for a re-ask (a new form).
  const never: QuestionId[] = [];
  if (at.sit?.practice === "reAsk") {
    const last = at.view.keyPoints.find((k) => k.id === points[0])?.evidence.filter((a) => !a.cancelled).at(-1);
    if (last) never.push(last.question);
  }
  // A question not yet asked this round first: new ones the top-up brings are taken as they land.
  const fresh = nextQuestion(at.view, points, at.now, at.rules, { ...choice, exclude: [...never, ...at.asked] });
  if (fresh) return { to: "question", question: fresh, again: false };
  if (at.asked.size === 0) return { to: "nothing" };
  // Round the bank again: the question asked longest ago that may be asked, never the one just asked while another can be.
  const order = [...at.asked];
  const last = order.at(-1);
  const only = (q: QuestionId) => nextQuestion(at.view, points, at.now, at.rules, { ...choice, exclude: [...never, ...order.filter((o) => o !== q)] });
  for (const q of order) {
    if (q === last) continue;
    const again = only(q);
    if (again) return { to: "question", question: again, again: true };
  }
  const same = last !== undefined ? only(last) : null;
  return same ? { to: "question", question: same, again: true } : { to: "nothing" };
}

/** The tally after an answer, right or not (`null`: not known yet, a typed answer the model is still to read: answered, neither right nor a miss). */
export function tally(t: Tally, right: boolean | null, rules: Rules): Tally {
  const misses = right === null ? t.misses : right ? 0 : t.misses + 1;
  return { answered: t.answered + 1, right: t.right + (right ? 1 : 0), misses, offer: misses >= rules.lessonOfferMisses };
}

/** A typed answer tallied as not known yet (`null`) is marked after all: right, or a miss in the row, as if known then. */
export function marked(t: Tally, right: boolean, rules: Rules): Tally {
  const misses = right ? 0 : t.misses + 1;
  return { ...t, right: t.right + (right ? 1 : 0), misses, offer: misses >= rules.lessonOfferMisses };
}

/** "Keep practising" at the offer: the round goes on, and the offer comes again only after as many misses in a row again. */
export const keepOn = (t: Tally): Tally => ({ ...t, misses: 0, offer: false });

/**
 * "I already know this": a question for each key point (a tap where there is one, so it is settled at once) and one transfer case,
 * all never answered by their key point: an answer to a question answered before can never count toward passing a run
 * (learning/evidence.ts `passedRun`), however long ago, so such a question is not offered.
 */
export function knowRun(view: Pick<IdeaView, "keyPoints">, rules: Rules, now: number): KnowRun {
  const questions: Question[] = [];
  for (const k of view.keyPoints) {
    const q = nextQuestion(view, [k.id], now, rules, { unanswered: true, exclude: questions.map((x) => x.id) });
    // A run with a key point it cannot ask, or no transfer case, could never be passed: right after the lesson is written, the
    // rest of the bank (the transfer cases with it) is still being written.
    if (!q) return { to: "wait" };
    questions.push(q);
  }
  const transfer = view.keyPoints.map((k) => nextQuestion(view, [k.id], now, rules, { transfer: true })).find((q) => q !== null) ?? null;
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
  if (level && levelGroup(level) === "holding") return { result: "passed" };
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

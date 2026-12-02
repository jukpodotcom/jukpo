/**
 * Practice: what to ask next on an idea, and when to offer the lesson again, for free study, a sitting's question and
 * "I already know this". Pure and synchronous: the same arguments give the same answer.
 *
 * A round never runs out: a question not yet asked comes first, then the bank is gone round again, longest ago first,
 * never the one just asked while another can be. Misses in a row offer the lesson again and never end anything; an
 * answer the model is still to read neither breaks nor extends the row. `ask` says `write` when the bank is short of a
 * question that upkeep would write, and `nothing` when writing could not give one either.
 */
import type { EventId, KeyPointId, QuestionId } from "../ids";
import type { SpaceLearning } from "../learning";
import { eligibility, nextQuestion, unusedTransfer, type Choice } from "../learning/bank";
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
  /** There is no question to give until upkeep writes one: the bank is short of what would be asked. */
  | { readonly to: "write" }
  /** There is no question to give, and writing could not give one. */
  | { readonly to: "nothing" };

/**
 * A round's answers since it began (or since "Keep practising"), in the order given, each as its grade stands now:
 * right, a miss, or not known yet (`null`: the model is still to read it).
 */
export type Answers = readonly (boolean | null)[];

/** "I already know this": the run's questions, or a wait while its unseen case is written. */
type KnowRun = { readonly to: "run"; readonly questions: readonly [Question, ...Question[]] } | { readonly to: "wait" };

/** Next in a run: its next question, or its end. */
type KnowNext =
  { readonly to: "question"; readonly index: number; readonly question: Question } | { readonly to: "end" };

/** How a run that is over stands. `missed`: the first key point it missed, where the lesson opens. */
type RunResult =
  | { readonly result: "passed" }
  | { readonly result: "reading" }
  | { readonly result: "missed"; readonly missed: KeyPointId | null };

/** Whether the round's answers end in the rules' misses in a row, which offer the lesson again (at Next). */
export function offersLesson(answers: Answers, rules: Rules): boolean {
  let misses = 0;
  for (let i = answers.length - 1; i >= 0 && answers[i] !== true; i--) if (answers[i] === false) misses++;
  return misses >= rules.lessonOfferMisses;
}

/** The points to ask about now, and what the most at risk of them is owed. */
function pointsToAsk(at: Pick<PracticeAt, "view" | "learning" | "sit">): { points: KeyPointId[]; choice: Choice } {
  const standing = at.learning.ideas.get(at.view.id);
  const ready = at.learning.ready.filter((x) => x.idea === at.view.id).map((x) => x.point);
  const points = at.sit ? [...at.sit.points] : ready.length > 0 ? ready : at.view.keyPoints.map((k) => k.id);
  // The most at risk point decides (`ready` is in that order) what its idea is owed.
  const first = standing?.points.find((p) => p.id === points[0]);
  const isReady = points[0] !== undefined && ready.includes(points[0]);
  const owed = !isReady ? undefined : first?.needsTransfer ? "transfer" : first?.needsTyped ? "typed" : undefined;
  return { points, choice: owed ? { owed } : {} };
}

/** The next question, or why there is none. */
export function ask(at: PracticeAt): Asked {
  const { points, choice } = pointsToAsk(at);
  const point = at.view.keyPoints.find((k) => k.id === points[0]);
  const none = (): Asked =>
    point && eligibility(point, at.now, at.rules) === "needs-writing" ? { to: "write" } : { to: "nothing" };
  // A re-ask is never the question the point was last answered with.
  const never: QuestionId[] = [];
  if (at.sit?.practice === "reAsk") {
    const last = point?.evidence.filter((a) => !a.cancelled).at(-1);
    if (last) never.push(last.question);
  }
  const fresh = nextQuestion(at.view, points, at.now, at.rules, { ...choice, exclude: [...never, ...at.asked] });
  if (fresh) return { to: "question", question: fresh, again: false };
  if (at.asked.size === 0) return none();
  // Round the bank again: the question asked longest ago, never the one just asked while another can be.
  const order = [...at.asked];
  const last = order.at(-1);
  const only = (q: QuestionId) =>
    nextQuestion(at.view, points, at.now, at.rules, {
      ...choice,
      exclude: [...never, ...order.filter((o) => o !== q)],
    });
  for (const q of order) {
    if (q === last) continue;
    const again = only(q);
    if (again) return { to: "question", question: again, again: true };
  }
  const same = last !== undefined ? only(last) : null;
  return same ? { to: "question", question: same, again: true } : none();
}

/**
 * "I already know this": a question for each key point and one transfer case, all never answered by their key point,
 * since such an answer can never count toward passing a run (learning/evidence.ts `passedRun`).
 */
export function knowRun(view: Pick<IdeaView, "keyPoints">, rules: Rules, now: number): KnowRun {
  const questions: Question[] = [];
  for (const k of view.keyPoints) {
    const q = nextQuestion(view, [k.id], now, rules, { unanswered: true, exclude: questions.map((x) => x.id) });
    // A run with a key point it cannot ask, or no transfer case, could never be passed: the rest of the bank is
    // still being written.
    if (!q) return { to: "wait" };
    questions.push(q);
  }
  const transfer = view.keyPoints.map(unusedTransfer).find((q) => q !== null) ?? null;
  if (!transfer) return { to: "wait" };
  const [first = transfer, ...rest] = [...questions, transfer];
  return { to: "run", questions: [first, ...rest] };
}

/** Next on question `index` of a run. */
export function knowNext(questions: readonly Question[], index: number): KnowNext {
  const question = questions[index + 1];
  return question ? { to: "question", index: index + 1, question } : { to: "end" };
}

/** A run that is over, as the record has its answers (`attempts`, in the order given) now. */
export function runResult(
  view: Pick<IdeaView, "id" | "keyPoints">,
  learning: Pick<SpaceLearning, "ideas">,
  attempts: readonly EventId[],
): RunResult {
  const level = learning.ideas.get(view.id)?.level;
  if (level && levelGroup(level) === "holding") return { result: "passed" };
  if (
    view.keyPoints.some((k) =>
      k.evidence.some(
        (a) => attempts.includes(a.id) && (a.outcome?.pending || (a.outcome === null && waitsForModel(a))),
      ),
    )
  )
    return { result: "reading" };
  // Not passed: the lesson opens at the first key point the run missed.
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

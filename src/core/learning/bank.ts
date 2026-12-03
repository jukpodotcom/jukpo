/**
 * The question bank, choosing: which question comes next for a key point and what its bank needs written, target by
 * target. Hides what "seen" and "reached" mean and `eligibility`, so Start, a sitting, practice and top-up never
 * disagree on whether a point can be asked. Callers may rely on: every function is pure; `nextQuestion` gives a
 * question of the bank (never a retired one), or null only if there is none.
 */
import type { KeyPointId, QuestionId } from "../ids";
import type { KeyPointView, IdeaView, AttemptView } from "../record/replay";
import type { Asks, Mark, Question, TargetKind } from "../types";
import { askFor } from "./catalogue";
import { succeeded } from "./evidence";
import { isTransfer, varietyOf } from "./kinds";
import type { Rules } from "./rules";

const DAY = 86_400_000;

const clamp = (n: number, [least, most]: readonly [number, number]): number => Math.min(Math.max(n, least), most);

interface Weighed {
  readonly mustHaves: readonly unknown[];
  readonly wrongs: readonly unknown[];
}

/** Must-haves plus wrong answers. */
export const weightOf = (point: Weighed): number => point.mustHaves.length + point.wrongs.length;

export const checksFor = (weight: number, rules: Pick<Rules, "checkWeight" | "checksPerPoint">): number =>
  clamp(Math.ceil(weight / rules.checkWeight), rules.checksPerPoint);

/** The one reading of "this question has been answered": a cancelled attempt does not count. */
export const isAnswerTo = (a: Pick<AttemptView, "question" | "cancelled">, question: QuestionId): boolean =>
  a.question === question && !a.cancelled;

const answers = (point: KeyPointView, question: QuestionId): AttemptView[] =>
  point.evidence.filter((a) => isAnswerTo(a, question));

const lastAnswered = (point: KeyPointView, question: QuestionId): number | null =>
  answers(point, question).reduce<number | null>((m, a) => (m === null || a.at > m ? a.at : m), null);

/** The one reading of "seen", shared with cold.ts and study/answers.ts: from the answer until `seenDays` later. */
export const stillSeen = (at: number | null, now: number, rules: Pick<Rules, "seenDays">): boolean =>
  at !== null && now < seenUntil(at, rules);

export const seenUntil = (at: number, rules: Pick<Rules, "seenDays">): number => at + rules.seenDays * DAY;

const unseen = (point: KeyPointView, question: QuestionId, now: number, rules: Rules): boolean =>
  !stillSeen(lastAnswered(point, question), now, rules);

/**
 * The one rule for whether practice may ask `q`: on one key point, not a transfer case, not a lesson card's check, not
 * held by a "not taught" report. Choosing and freshness both read it, so a check or held question never makes a bank
 * look fresh.
 */
const asksAsPractice = (point: KeyPointView, q: Question): boolean =>
  !isTransfer(q) && q.card === undefined && q.keyPoints.length === 1 && !point.held.includes(q.id);

const practiceOf = (point: KeyPointView): Question[] => point.bank.filter((q) => asksAsPractice(point, q));
const transfersOf = (point: KeyPointView): Question[] =>
  point.bank.filter((q) => isTransfer(q) && !point.held.includes(q.id));

/** A question to write: for the n-th target of its key point (from 0), of the type code chose for it. */
export interface Slot {
  readonly target: number;
  readonly asks: Asks;
}

/** What a key point's bank needs written: a question for each slot, and whether a transfer case. */
export interface Need {
  readonly slots: readonly Slot[];
  readonly transfer: boolean;
}

/** A target as the bank counts it: its kind, the types its questions ask, and whether one is unseen. */
interface Held {
  readonly kind: TargetKind;
  readonly asked: readonly Asks[];
  readonly fresh: boolean;
}

/**
 * A slot for each of the first `reach` targets with no unseen question and fewer than `questionsPerTarget`: at the cap
 * its seen questions come round again. Its type is the one its kind's row has asked least, best first.
 */
function slotsOf(targets: readonly Held[], reach: number, rules: Pick<Rules, "questionsPerTarget">): Slot[] {
  return targets
    .slice(0, reach)
    .flatMap((t, target) =>
      t.fresh || t.asked.length >= rules.questionsPerTarget ? [] : [{ target, asks: askFor(t.kind, t.asked) }],
    );
}

/** For each target in order, its kind and the types of the questions written for it so far. */
type Written = readonly { readonly kind: TargetKind; readonly asked: readonly Asks[] }[];

/**
 * What a lesson's first bank asks for on a key point: a question for each of its first `firstBank` targets, and a
 * spare on the first, of its next type, so that one question dropped there does not keep the learner waiting.
 */
export function firstSlots(targets: Written, rules: Pick<Rules, "firstBank" | "questionsPerTarget">): Slot[] {
  const slots = slotsOf(
    targets.map((t) => ({ ...t, fresh: t.asked.length > 0 })),
    rules.firstBank,
    rules,
  );
  const [first] = slots;
  const kind = targets[0]?.kind;
  return first?.target === 0 && kind !== undefined
    ? [...slots, { target: 0, asks: askFor(kind, [...(targets[0]?.asked ?? []), first.asks]) }]
    : slots;
}

/**
 * What the first bank's top-up asks for, once, while the learner waits: a question on the key point's first target if
 * it has none, which practice asks first. Everything else the first bank lacks is upkeep's, written ahead.
 */
export const topUpSlots = (targets: Written, rules: Pick<Rules, "questionsPerTarget">): Slot[] =>
  slotsOf(
    targets.map((t) => ({ ...t, fresh: t.asked.length > 0 })),
    1,
    rules,
  );

/** The practice questions of each of the key point's targets, in its order. */
const byTarget = (point: KeyPointView): Question[][] => {
  const practice = practiceOf(point);
  return point.targets.map((t) => practice.filter((q) => q.target === t.id));
};

/**
 * When each of the key point's targets, in its order, was last passed (an answer to one of its questions with a
 * confirmed success), or null if never. Worked out from the answers, so it is stored nowhere.
 */
function passedAt(point: KeyPointView): (number | null)[] {
  return byTarget(point).map((qs) =>
    qs
      .flatMap((q) => answers(point, q.id))
      .filter((a) => a.outcome !== null && a.outcome.confirmed && succeeded(a.outcome.mark))
      .reduce<number | null>((last, a) => (last === null || a.at > last ? a.at : last), null),
  );
}

/** How many targets the learner has reached: the first always, and each after one that was passed. */
function reachedOf(point: KeyPointView): number {
  const passed = passedAt(point);
  let reached = Math.min(1, passed.length);
  while (reached < passed.length && passed[reached - 1] !== null) reached++;
  return reached;
}

/**
 * The order the key point's targets are asked in, as a rank for each target id: the first not yet passed, in the
 * lesson's order, then, with every target passed, the one passed longest ago. A question on no target comes last.
 */
function targetRank(point: KeyPointView): (q: Question) => number {
  const passed = passedAt(point);
  const order = point.targets
    .map((t, n) => ({ id: t.id, n, at: passed[n] ?? null }))
    .sort((a, b) => (a.at === null ? (b.at === null ? a.n - b.n : -1) : b.at === null ? 1 : a.at - b.at));
  const rank = new Map(order.map((t, i) => [t.id, i]));
  return (q) => (q.target === undefined ? order.length : (rank.get(q.target) ?? order.length));
}

/**
 * What the key point's bank needs, or null if it is not short: a slot for each target the learner has reached, and the
 * next (written ahead), that has no unseen question; and a transfer case while fewer than `transferUnseen` are unused.
 */
export function refillNeed(point: KeyPointView, now: number, rules: Rules): Need | null {
  const questions = byTarget(point);
  const held = point.targets.map((t, n) => ({
    kind: t.kind,
    asked: (questions[n] ?? []).map((q) => q.asks),
    fresh: (questions[n] ?? []).some((q) => unseen(point, q.id, now, rules)),
  }));
  const slots = slotsOf(held, reachedOf(point) + 1, rules);
  const transfer = transfersOf(point).filter((q) => answers(point, q.id).length === 0).length < rules.transferUnseen;
  return slots.length > 0 || transfer ? { slots, transfer } : null;
}

type Point = { readonly id: KeyPointId; readonly text: string };

/**
 * The one place a refill request's key points are built: each short point with the prompts its bank already holds (so
 * none is repeated), and the words of the rest (`others`, for telling apart).
 */
export function refillAsk<P extends Point, Q extends { readonly prompt: string }>(
  points: readonly P[],
  bankOf: (point: P) => readonly Q[],
  need: (point: P) => Need | null,
): { points: { point: P; need: Need; have: { prompts: string[] } }[]; others: string[] } {
  const short = points.flatMap((point) => {
    const needs = need(point);
    return needs ? [{ point, need: needs, have: { prompts: bankOf(point).map((q) => q.prompt) } }] : [];
  });
  return { points: short, others: points.filter((p) => !short.some((s) => s.point.id === p.id)).map((p) => p.text) };
}

/**
 * The one place that says when a bank is topped up ahead: a target within reach has no unseen question, or, once a
 * practice question (not only a card's check) has been answered, fewer unused transfer cases than `transferUnseen`.
 */
export function runningOut(point: KeyPointView, now: number, rules: Rules): boolean {
  const need = refillNeed(point, now, rules);
  if (need === null) return false;
  if (need.slots.length > 0) return true;
  const byId = new Map(point.bank.map((q) => [q.id, q]));
  return point.evidence.some((a) => !a.cancelled && byId.get(a.question)?.card === undefined);
}

export function pointsShort(idea: Pick<IdeaView, "keyPoints">, now: number, rules: Rules): boolean {
  return idea.keyPoints.some((k) => refillNeed(k, now, rules) !== null);
}

export function bankShort(idea: Pick<IdeaView, "keyPoints">, now: number, rules: Rules): boolean {
  return needsWhole(idea) || pointsShort(idea, now, rules);
}

export function needsWhole(idea: Pick<IdeaView, "keyPoints">): boolean {
  return (
    idea.keyPoints.length > 1 &&
    !idea.keyPoints.some((k) => k.bank.some((q) => q.keyPoints.length > 1 && q.form === "typed"))
  );
}

const lowest: Record<Mark, number> = { gotIt: 3, mostly: 2, partly: 1, notYet: 0 };

/**
 * Transfer cases used and failed (Partly or Not yet): spent, to be retired and replaced. A passed one is never asked
 * again.
 */
export function spentTransfers(point: KeyPointView): QuestionId[] {
  return transfersOf(point)
    .filter((q) =>
      answers(point, q.id).some((a) => {
        const marks = a.grades.flatMap((g) => {
          const m = g.points[point.id]?.mark;
          return m && m !== "untested" ? [lowest[m]] : [];
        });
        return marks.length > 0 && Math.min(...marks) <= lowest["partly"];
      }),
    )
    .map((q) => q.id);
}

export interface Choice {
  /**
   * Given first when the bank has it; otherwise ordinary practice is given, so an owed question not yet written never
   * leaves a ready point with nothing to ask.
   */
  readonly owed?: "transfer" | "typed";
  /** Only a question never answered, however long ago: a run needs it, as a question answered before cannot pass it. */
  readonly unanswered?: boolean;
  readonly exclude?: readonly QuestionId[];
}

export const unusedTransfer = (point: KeyPointView): Question | null =>
  transfersOf(point).find((q) => answers(point, q.id).length === 0) ?? null;

/**
 * The one reading of whether a key point can be asked now: `askable`, `needs-writing` (a refill would write one), or
 * `nothing` (every question is a card's check or held, and the bank is at the cap).
 */
export type Eligibility = "askable" | "needs-writing" | "nothing";

export function eligibility(point: KeyPointView, now: number, rules: Rules): Eligibility {
  if (askable(point)) return "askable";
  return (refillNeed(point, now, rules)?.slots.length ?? 0) > 0 ? "needs-writing" : "nothing";
}

export const askable = (point: KeyPointView): boolean => point.bank.some((q) => asksAsPractice(point, q));

/**
 * The next question for these key points: what the first is owed (`Choice`), else an unseen whole-idea question when
 * two or more are asked together, else an unseen practice question: on the first target not yet passed (or, all
 * passed, the one passed longest ago), of the type, way and case used longest ago.
 * With none unseen, the typed one answered longest ago (a seen tap can only be practice, a typed answer can still be
 * cold), a tap only when there is no typed one.
 */
export function nextQuestion(
  idea: Pick<IdeaView, "keyPoints">,
  keyPoints: readonly KeyPointId[],
  now: number,
  rules: Rules,
  pick: Choice = {},
): Question | null {
  const points = keyPoints.flatMap((id) => idea.keyPoints.find((k) => k.id === id) ?? []);
  const first = points[0];
  if (!first) return null;
  const skip = new Set(pick.exclude ?? []);
  const transfer =
    pick.owed === "transfer"
      ? transfersOf(first).find((q) => !skip.has(q.id) && answers(first, q.id).length === 0)
      : undefined;
  if (transfer) return transfer;
  if (points.length > 1) {
    const wholes = idea.keyPoints
      .flatMap((k) => k.bank)
      .filter(
        (q, i, all) =>
          q.keyPoints.length > 1 &&
          q.form === "typed" &&
          !idea.keyPoints.some((k) => k.held.includes(q.id)) &&
          all.findIndex((o) => o.id === q.id) === i &&
          !skip.has(q.id),
      );
    const asked = (q: Question) => Math.max(-1, ...idea.keyPoints.flatMap((k) => answers(k, q.id).map((a) => a.at)));
    const fresh = wholes.filter((q) => !stillSeen(asked(q), now, rules)).sort((a, b) => asked(a) - asked(b));
    if (fresh[0]) return fresh[0];
  }
  const ordinary = practiceOf(first).filter(
    (q) => !skip.has(q.id) && (!pick.unanswered || answers(first, q.id).length === 0),
  );
  const typedOnly = pick.owed === "typed" ? ordinary.filter((q) => q.form === "typed") : [];
  const all = typedOnly.length > 0 ? typedOnly : ordinary;
  const fresh = all.filter((q) => unseen(first, q.id, now, rules));
  if (fresh.length === 0) {
    const typed = all.filter((q) => q.form === "typed");
    return (
      [...(typed.length > 0 ? typed : all)].sort(
        (a, b) => (lastAnswered(first, a.id) ?? -1) - (lastAnswered(first, b.id) ?? -1),
      )[0] ?? null
    );
  }
  const byId = new Map(first.bank.map((q) => [q.id, q]));
  const typeLast = new Map<string, number>();
  const wayLast = new Map<string, number>();
  const caseLast = new Map<string, number>();
  for (const a of first.evidence) {
    const q = byId.get(a.question);
    if (!q || a.cancelled) continue;
    typeLast.set(q.asks, Math.max(typeLast.get(q.asks) ?? -1, a.at));
    wayLast.set(varietyOf(q), Math.max(wayLast.get(varietyOf(q)) ?? -1, a.at));
    if (q.case) caseLast.set(q.case, Math.max(caseLast.get(q.case) ?? -1, a.at));
  }
  // The target comes first (the first not passed), then, within it, the type and the way of asking (a sort, a
  // cloze…) used longest ago, so a point is not asked the same way again while another waits.
  const rank = targetRank(first);
  const score = (q: Question): [number, number, number, number] => [
    rank(q),
    typeLast.get(q.asks) ?? -1,
    wayLast.get(varietyOf(q)) ?? -1,
    q.case ? (caseLast.get(q.case) ?? -1) : -1,
  ];
  const [best] = fresh
    .map((q, i) => ({ q, i, s: score(q) }))
    .sort((a, b) => a.s[0] - b.s[0] || a.s[1] - b.s[1] || a.s[2] - b.s[2] || a.s[3] - b.s[3] || a.i - b.i);
  if (!best) throw new Error("no unseen question to prefer");
  return best.q;
}

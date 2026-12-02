/**
 * The question bank, choosing: which question comes next for a key point, and when a key point's bank needs more.
 *
 * Hides: a key point's weight and what it implies for lesson checks and bank size (`weightOf`, `checksFor`,
 * `bankSizeOf`); what "seen" means (answered within `seenDays`, not cancelled); the least-recently-used choice of type,
 * way of asking and context; that a transfer case stays unseen until used; when a bank is short or about to run out
 * (`refillNeed`, `runningOut`), the only moment it is topped up unasked; and `eligibility`, so Start, a sitting,
 * practice
 * and top-up never disagree on whether a point can be asked. It reads replayed state, the rules and `now`; it writes
 * nothing and asks no model.
 *
 * Callers may rely on: every function is pure; `nextQuestion` gives a question of the bank (never a retired one) or
 * null
 * only if there is none, whatever the point is owed; a refill need is null when nothing is short.
 */
import type { KeyPointId, QuestionId } from "../ids";
import type { KeyPointView, IdeaView, AttemptView } from "../record/replay";
import type { Mark, Question } from "../types";
import { kindOf, varietyOf, type KindFacts } from "./kinds";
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

export const bankSizeOf = (weight: number, rules: Pick<Rules, "bankRange">): number =>
  clamp(weight + 1, rules.bankRange);

export const firstSizeOf = (weight: number, rules: Pick<Rules, "bankRange" | "firstBank">): number =>
  Math.min(rules.firstBank, bankSizeOf(weight, rules));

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
 * look fresh. A check still counts toward the bank's size (`haveOf`); `firstNeed` is the one count that leaves it out.
 */
const asksAsPractice = (point: KeyPointView, q: Question): boolean =>
  q.type !== "transfer" && q.card === undefined && q.keyPoints.length === 1 && !point.held.includes(q.id);

const practiceOf = (point: KeyPointView): Question[] => point.bank.filter((q) => asksAsPractice(point, q));
const transfersOf = (point: KeyPointView): Question[] =>
  point.bank.filter((q) => q.type === "transfer" && !point.held.includes(q.id));

export const MIN_TYPES = 3;

interface Counted {
  readonly type: Question["type"];
  readonly keyPoints: readonly KeyPointId[];
}

interface BankHave {
  readonly practice: number;
  /** The practice questions that practice may ask and are unseen. */
  readonly fresh: number;
  readonly types: number;
  readonly transfers: number;
}

/**
 * How many practice questions (the largest of: up to `bankSizeOf`, unseen ones up to the same, types up to `MIN_TYPES`)
 * and whether a transfer case a key point of this `weight` needs; null if it is not short.
 *
 * The greatest of `bankRange` caps the freshness top-up (seen questions come round again after `seenDays`) and nothing
 * is retired to make room; only the type minimum may take a bank past the cap.
 */
export function needOf(have: BankHave, weight: number, rules: Rules): { practice: number; transfer: boolean } | null {
  const size = bankSizeOf(weight, rules);
  const room = Math.max(0, rules.bankRange[1] - have.practice);
  const unseen = have.fresh < rules.refillBelow ? Math.min(size - have.fresh, room) : 0;
  const practice = Math.max(size - have.practice, unseen, have.types < MIN_TYPES ? MIN_TYPES - have.types : 0, 0);
  const transfer = have.transfers < rules.transferUnseen;
  return practice > 0 || transfer ? { practice, transfer } : null;
}

/**
 * Practice questions still to write before the lesson is ready, up to `firstSizeOf`; a card's check is not one of them.
 * Never a transfer case: that, and the rest of the bank, is `needOf`'s, written ahead by upkeep.
 */
export function firstNeed<Q extends Counted & { readonly card?: number }>(
  id: KeyPointId,
  weight: number,
  questions: readonly Q[],
  rules: Rules,
): { practice: number; transfer: false } | null {
  const unasked = questions.filter(
    (q) => q.keyPoints.length === 1 && q.keyPoints[0] === id && q.type !== "transfer" && q.card === undefined,
  ).length;
  const practice = Math.max(0, firstSizeOf(weight, rules) - unasked);
  return practice > 0 ? { practice, transfer: false } : null;
}

export function haveOf<Q extends Counted>(
  id: KeyPointId,
  questions: readonly Q[],
  fresh: (q: Q) => boolean,
  unused: (q: Q) => boolean,
): BankHave {
  const mine = questions.filter((q) => q.keyPoints.length === 1 && q.keyPoints[0] === id);
  const practice = mine.filter((q) => q.type !== "transfer");
  return {
    practice: practice.length,
    fresh: practice.filter(fresh).length,
    types: new Set(practice.map((q) => q.type)).size,
    transfers: mine.filter((q) => q.type === "transfer" && unused(q)).length,
  };
}

const bankHave = (point: KeyPointView, now: number, rules: Rules): BankHave =>
  haveOf(
    point.id,
    point.bank,
    (q) => asksAsPractice(point, q) && unseen(point, q.id, now, rules),
    (q) => answers(point, q.id).length === 0,
  );

export function refillNeed(
  point: KeyPointView,
  now: number,
  rules: Rules,
): { practice: number; transfer: boolean } | null {
  return needOf(bankHave(point, now, rules), weightOf(point), rules);
}

type Need = { readonly practice: number; readonly transfer: boolean };

/**
 * The one place a refill request's key points are built: each short point with what its bank already holds (so none is
 * repeated and the cap on one kind counts them), and the words of the rest (`others`, for telling apart).
 */
export function refillAsk<
  P extends { readonly id: KeyPointId; readonly text: string },
  Q extends KindFacts & { readonly prompt: string },
>(
  points: readonly P[],
  bankOf: (point: P) => readonly Q[],
  need: (point: P) => Need | null,
): {
  points: { point: P; need: Need; have: { types: string[]; prompts: string[]; kinds: string[] } }[];
  others: string[];
} {
  const short = points.flatMap((point) => {
    const needs = need(point);
    if (!needs) return [];
    const mine = bankOf(point);
    return [
      {
        point,
        need: needs,
        have: {
          types: [...new Set(mine.map((q) => q.type))],
          prompts: mine.map((q) => q.prompt),
          kinds: mine.flatMap((q) => kindOf(q) ?? []),
        },
      },
    ];
  });
  return { points: short, others: points.filter((p) => !short.some((s) => s.point.id === p.id)).map((p) => p.text) };
}

/**
 * The one place that says when a bank is topped up ahead: fewer unseen practice questions than `refillBelow`, or, once
 * a practice question (not only a card's check) has been answered, fewer unused transfer cases than `transferUnseen`.
 */
export function runningOut(point: KeyPointView, now: number, rules: Rules): boolean {
  // A bank at the cap whose questions were all seen is short of nothing: they come round again.
  if (refillNeed(point, now, rules) === null) return false;
  const have = bankHave(point, now, rules);
  if (have.fresh < rules.refillBelow) return true;
  const byId = new Map(point.bank.map((q) => [q.id, q]));
  const practised = point.evidence.some((a) => !a.cancelled && byId.get(a.question)?.card === undefined);
  return practised && have.transfers < rules.transferUnseen;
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
  return (refillNeed(point, now, rules)?.practice ?? 0) > 0 ? "needs-writing" : "nothing";
}

export const askable = (point: KeyPointView): boolean => point.bank.some((q) => asksAsPractice(point, q));

/**
 * The next question for these key points: what the first is owed (`Choice`), else an unseen whole-idea question when
 * two or more are asked together, else the unseen practice question whose type, way and context were used longest ago.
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
  const contextLast = new Map<string, number>();
  for (const a of first.evidence) {
    const q = byId.get(a.question);
    if (!q || a.cancelled) continue;
    typeLast.set(q.type, Math.max(typeLast.get(q.type) ?? -1, a.at));
    wayLast.set(varietyOf(q), Math.max(wayLast.get(varietyOf(q)) ?? -1, a.at));
    if (q.context) contextLast.set(q.context, Math.max(contextLast.get(q.context) ?? -1, a.at));
  }
  // The way of asking (a sort, a cloze…) comes second, so a point is not asked the same way again while another waits.
  const score = (q: Question): [number, number, number] => [
    typeLast.get(q.type) ?? -1,
    wayLast.get(varietyOf(q)) ?? -1,
    q.context ? (contextLast.get(q.context) ?? -1) : -1,
  ];
  const [best] = fresh
    .map((q, i) => ({ q, i, s: score(q) }))
    .sort((a, b) => a.s[0] - b.s[0] || a.s[1] - b.s[1] || a.s[2] - b.s[2] || a.i - b.i);
  if (!best) throw new Error("no unseen question to prefer");
  return best.q;
}

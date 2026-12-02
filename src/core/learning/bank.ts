/**
 * The question bank, choosing: which question comes next for a key point, and
 * when a key point's bank needs more.
 *
 * Hides: how much a key point deserves (its weight: must-haves plus wrong answers, and from it how many lesson checks
 * and how many bank questions: `weightOf`, `checksFor`, `bankSizeOf`, the only place that says), what "seen" means
 * (answered within the rules' `seenDays`, and not cancelled; a skipped question is not seen; "unanswered" is the
 * stricter never answered, which an "I already know this" run needs), the least-recently-used choice (the type, then
 * the way of asking, then the context, that the key point's answers used longest ago, ties in bank order), that a
 * transfer case is kept unseen until it is used and never comes from an ordinary pick, that whole-idea questions are
 * for when two or more of an idea's key points are asked together, when a key point is short of the
 * bank's size (`refillNeed`: how many more), and when it is about to run out
 * (`runningOut`: fewer unseen practice questions than the rules'
 * `refillBelow`, or, once practised, no unused transfer case), which is the
 * only moment a bank is topped up without the learner asking; before a
 * lesson is ready, what its first practice needs (`firstNeed`); and what a refill request says of each key point it
 * writes for (`refillAsk`: its need, and what its bank already has). It also owns eligibility (`eligibility`): whether
 * a key point can be asked now, needs a question written first, or has nothing to ask, so Start, a sitting's choice,
 * practice and its top-up never disagree. It reads the replayed state and the rules and `now`; it writes nothing and
 * asks no model.
 *
 * What a caller may rely on: every function is pure and returns the same for
 * the same arguments; `nextQuestion` gives a question of the bank (never a
 * retired one) or null only if there is none to give, whatever the point is owed; a refill need is null
 * when nothing is short.
 */
import type { KeyPointId, QuestionId } from "../ids";
import type { KeyPointView, IdeaView, AttemptView } from "../record/replay";
import type { Mark, Question } from "../types";
import { kindOf, varietyOf, type KindFacts } from "./kinds";
import type { Rules } from "./rules";

const DAY = 86_400_000;

const clamp = (n: number, [least, most]: readonly [number, number]): number => Math.min(Math.max(n, least), most);

/**
 * What of a key point its weight needs: both a `KeyPointView` and what a lesson or a bank request carries have these.
 */
interface Weighed {
  readonly mustHaves: readonly unknown[];
  readonly wrongs: readonly unknown[];
}

/**
 * A key point's weight: its must-haves plus its wrong answers (written with the lesson: 1 to 4 and 1 to 3, so 2 to 7).
 */
export const weightOf = (point: Weighed): number => point.mustHaves.length + point.wrongs.length;

/** How many lesson checks a key point of this weight gets: one per `checkWeight` of it, within `checksPerPoint`. */
export const checksFor = (weight: number, rules: Pick<Rules, "checkWeight" | "checksPerPoint">): number =>
  clamp(Math.ceil(weight / rules.checkWeight), rules.checksPerPoint);

/**
 * How many practice questions a key point of this weight is brought up to: its weight plus one, within `bankRange`. A
 * refill does not grow a bank past the greatest of `bankRange` (see `needOf`).
 */
export const bankSizeOf = (weight: number, rules: Pick<Rules, "bankRange">): number =>
  clamp(weight + 1, rules.bankRange);

/**
 * How many practice questions the first bank asks for on a key point of this weight: the rules' `firstBank`, never more
 * than its bank.
 */
export const firstSizeOf = (weight: number, rules: Pick<Rules, "bankRange" | "firstBank">): number =>
  Math.min(rules.firstBank, bankSizeOf(weight, rules));

/**
 * Whether the attempt is an answer to the question that stands (a cancelled one does not): the one reading of "this
 * question has been answered".
 */
export const isAnswerTo = (a: Pick<AttemptView, "question" | "cancelled">, question: QuestionId): boolean =>
  a.question === question && !a.cancelled;

const answers = (point: KeyPointView, question: QuestionId): AttemptView[] =>
  point.evidence.filter((a) => isAnswerTo(a, question));

/** When the question was last answered, or null if it never was. */
const lastAnswered = (point: KeyPointView, question: QuestionId): number | null =>
  answers(point, question).reduce<number | null>((m, a) => (m === null || a.at > m ? a.at : m), null);

/**
 * Whether a question last answered at `at` (null: never) is still seen at `now`: from the answer until the rules'
 * `seenDays` later (`seenUntil`), and unseen again from that moment. The one reading of "seen": for choosing here, for
 * cold (a tap still seen is practice, cold.ts) and for when such an answer would count again (study/answers.ts).
 */
export const stillSeen = (at: number | null, now: number, rules: Pick<Rules, "seenDays">): boolean =>
  at !== null && now < seenUntil(at, rules);

/** The moment a question answered at `at` is unseen again. */
export const seenUntil = (at: number, rules: Pick<Rules, "seenDays">): number => at + rules.seenDays * DAY;

/** Whether the question has not been answered in the rules' `seenDays` before `now`. */
const unseen = (point: KeyPointView, question: QuestionId, now: number, rules: Rules): boolean =>
  !stillSeen(lastAnswered(point, question), now, rules);

/**
 * Whether practice may ask `q` of the key point, the one rule for it: on it alone, not a transfer case, not a lesson
 * card's check (asked while the card is read), not held back by a "not taught" report. Choosing (`practiceOf`) and how
 * fresh a bank is (`refillNeed`, `runningOut`) both read it, so a check or a held question never makes a bank look
 * fresh. A check still counts toward the bank's size (`haveOf`), so a bank holds its checks and its practice questions
 * together; `firstNeed` is the one count that leaves them out.
 */
const asksAsPractice = (point: KeyPointView, q: Question): boolean =>
  q.type !== "transfer" && q.card === undefined && q.keyPoints.length === 1 && !point.held.includes(q.id);

/** A key point's practice questions, the only ones practice may ask (`asksAsPractice`). */
const practiceOf = (point: KeyPointView): Question[] => point.bank.filter((q) => asksAsPractice(point, q));
const transfersOf = (point: KeyPointView): Question[] =>
  point.bank.filter((q) => q.type === "transfer" && !point.held.includes(q.id));

/** A key point's practice questions are asked over at least this many types. */
export const MIN_TYPES = 3;

/** What of a question the counting needs: both a bank's `Question` and one not yet written have it. */
interface Counted {
  readonly type: Question["type"];
  readonly keyPoints: readonly KeyPointId[];
}

/** What a key point's bank holds, as the shortfall is worked out. */
interface BankHave {
  /** Practice questions (one key point, not a transfer case). */
  readonly practice: number;
  /** Of those, the ones practice may ask (`asksAsPractice`) that are unseen in the rules' `seenDays`. */
  readonly fresh: number;
  /** Distinct types among the practice questions. */
  readonly types: number;
  /** Transfer cases never used. */
  readonly transfers: number;
}

/**
 * How many more a key point of this `weight` needs, the one place that says so: practice questions, enough to bring its
 * total up to `bankSizeOf` its weight, its unseen ones up to the same, and its types up to `MIN_TYPES` (the largest of
 * the three); and a transfer case if it keeps fewer unused ones than the rules say. Null if it is not short.
 *
 * The greatest of `bankRange` caps the freshness top-up: a bank that holds that many practice questions is not asked
 * for more because they were all seen (they come round again after `seenDays`), and one nearer the cap is asked only
 * for what fits under it. Nothing is retired to make room. Only the type minimum may take a bank past the cap, by what
 * its missing types need.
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
 * How many more a key point needs before its lesson is ready: practice questions not yet asked (a lesson's card check
 * is asked while it is read, so it is not one of them) up to `firstSizeOf` the point's weight. Never a transfer case:
 * that, and the rest up to `bankSizeOf`, is `needOf`'s, written ahead by upkeep. Null if it is not short.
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

/**
 * What `questions` give key point `id`; `fresh` and `unused` say which are unseen in the window and which transfer
 * cases were never asked.
 */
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

/** What a key point's own bank holds now: fresh only what practice may ask and has not seen in the window. */
const bankHave = (point: KeyPointView, now: number, rules: Rules): BankHave =>
  haveOf(
    point.id,
    point.bank,
    (q) => asksAsPractice(point, q) && unseen(point, q.id, now, rules),
    (q) => answers(point, q.id).length === 0,
  );

/** How many more a key point of the idea's bank needs; null if it is not short. */
export function refillNeed(
  point: KeyPointView,
  now: number,
  rules: Rules,
): { practice: number; transfer: boolean } | null {
  return needOf(bankHave(point, now, rules), weightOf(point), rules);
}

/** What a key point needs written: practice questions, and whether a transfer case. */
type Need = { readonly practice: number; readonly transfer: boolean };

/**
 * A refill request's key points, the one place they are built (a first bank topped up, upkeep): each of `points` that
 * `need` says is short, in order, with what `bankOf` it already holds (the types used and the prompts, so none is
 * repeated, and the kinds, so the cap on one kind counts them), and the words of the rest (`others`, for telling
 * apart).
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
 * Whether practice on a key point is about to run out, the one place that says when a bank is topped up ahead: fewer
 * unseen practice questions than the rules' `refillBelow`, or, once the learner has answered a practice question on it
 * (not only a card's quick check), fewer unused transfer cases than `transferUnseen`. A first bank (the rules'
 * `firstBank` questions, a lesson's checks answered while it is read) is not running out until practice on it has
 * begun.
 */
export function runningOut(point: KeyPointView, now: number, rules: Rules): boolean {
  // Not while nothing can be written: a bank at the cap whose questions were all seen is short of nothing (`needOf`),
  // and they come round again.
  if (refillNeed(point, now, rules) === null) return false;
  const have = bankHave(point, now, rules);
  if (have.fresh < rules.refillBelow) return true;
  const byId = new Map(point.bank.map((q) => [q.id, q]));
  const practised = point.evidence.some((a) => !a.cancelled && byId.get(a.question)?.card === undefined);
  return practised && have.transfers < rules.transferUnseen;
}

/**
 * Whether some key point of an idea is short of its bank (`refillNeed`): what a top-up can write for a run of "I
 * already know this".
 */
export function pointsShort(idea: Pick<IdeaView, "keyPoints">, now: number, rules: Rules): boolean {
  return idea.keyPoints.some((k) => refillNeed(k, now, rules) !== null);
}

/**
 * Whether an idea's bank is short of what upkeep would write: a key point short of its bank, or the whole-idea question
 * it has none of.
 */
export function bankShort(idea: Pick<IdeaView, "keyPoints">, now: number, rules: Rules): boolean {
  return needsWhole(idea) || pointsShort(idea, now, rules);
}

/** Whether an idea of two or more key points has no whole-idea question to ask when they are revisited together. */
export function needsWhole(idea: Pick<IdeaView, "keyPoints">): boolean {
  return (
    idea.keyPoints.length > 1 &&
    !idea.keyPoints.some((k) => k.bank.some((q) => q.keyPoints.length > 1 && q.form === "typed"))
  );
}

const lowest: Record<Mark, number> = { gotIt: 3, mostly: 2, partly: 1, notYet: 0 };

/**
 * The key point's transfer cases that were used and failed (the lowest mark any grader gave this key point was Partly
 * or Not yet): they are spent, to be retired and replaced. A passed one stays and is simply never asked again.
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

/** How a question is chosen: what the first key point is owed, and what may not be given. */
export interface Choice {
  /**
   * What the first key point is owed, given first when its bank has it: an unused transfer case, or a typed answer.
   * When it has none, its ordinary practice is given all the same, so an owed question not written yet never leaves a
   * ready point with nothing to ask (upkeep writes the missing transfer case: `runningOut`).
   */
  readonly owed?: "transfer" | "typed";
  /**
   * Only a practice question this key point never answered (an answer that was cancelled does not count), however long
   * ago the others were: what a run needs, as a question answered before cannot pass it.
   */
  readonly unanswered?: boolean;
  /** Questions not to give (the one just asked, for a re-ask). */
  readonly exclude?: readonly QuestionId[];
}

/** The key point's transfer case never used, or null: what a run of "I already know this" ends on. */
export const unusedTransfer = (point: KeyPointView): Question | null =>
  transfersOf(point).find((q) => answers(point, q.id).length === 0) ?? null;

/**
 * Whether a key point can be asked now, the one reading of it (Start, a sitting's choice, practice and its top-up read
 * it): `askable` when it has a practice question, which `nextQuestion` gives whatever the point is owed;
 * `needs-writing` when it has none and a refill would write one (`refillNeed`); else `nothing` (each question it keeps
 * is a card's check or held back, and its bank is at the cap).
 */
export type Eligibility = "askable" | "needs-writing" | "nothing";

export function eligibility(point: KeyPointView, now: number, rules: Rules): Eligibility {
  if (askable(point)) return "askable";
  return (refillNeed(point, now, rules)?.practice ?? 0) > 0 ? "needs-writing" : "nothing";
}

/**
 * Whether a key point has a question to ask now (`eligibility` is `askable`): what reads no clock or rules, for Start
 * and a sitting's choice.
 */
export const askable = (point: KeyPointView): boolean => point.bank.some((q) => asksAsPractice(point, q));

/**
 * The next question for these key points of an idea. What the first is owed comes first when its bank has it
 * (`Choice`). Two or more asked together get a whole-idea question if one is unseen;
 * otherwise (and for one key point) the practice question, unseen in the rules' `seenDays`, whose type and then context
 * the key point's answers used longest ago ("unseen" is a window: a question answered more than `seenDays` ago is
 * unseen again; a run asks for `unanswered` instead, never answered at all). With none unseen, the typed one answered
 * longest ago (a tap seen within `seenDays` can only be practice, a typed answer can still be cold); a tap only when
 * there is no typed one.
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
  // Owed a typed answer: a typed question when there is one, else any.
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
  // When each type and context was last used for this key point, by answers to questions still in its bank.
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
  // Then the way of asking (a sort, a cloze, a plain choice…), so a key point is not asked the same way again and again
  // while another way waits.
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

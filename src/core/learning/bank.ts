/**
 * The question bank, choosing: which question comes next for a key point, and
 * when a key point's bank needs more.
 *
 * Hides: what "seen" means (answered, and not cancelled; a skipped question is
 * not seen), the least-recently-used choice (the type, then the context, that
 * the key point's answers used longest ago, ties in bank order), that a
 * transfer case is kept unseen until it is used and never comes from an
 * ordinary pick, that whole-idea questions are for when two or more of an
 * idea's key points are asked together, and when a key point is short: fewer
 * unseen practice questions than the rules' `refillBelow`, or no unseen
 * transfer case. It reads the replayed state and the rules and `now`; it
 * writes nothing and asks no model.
 *
 * What a caller may rely on: every function is pure and returns the same for
 * the same arguments; `nextQuestion` gives a question of the bank (never a
 * retired one) or null only if there is none to give; a refill need is null
 * when nothing is short.
 */
import type { KeyPointId, QuestionId } from "../ids";
import type { KeyPointView, IdeaView, AttemptView } from "../replay";
import type { Question } from "../types";
import type { Rules } from "./rules";

const DAY = 86_400_000;

/** How many unseen transfer cases a key point keeps. Until the rules carry it (`transferUnseen`), one. */
const transferUnseen = (rules: Rules): number => (rules as Partial<{ transferUnseen: number }>).transferUnseen ?? 1;

const answers = (point: KeyPointView, question: QuestionId): AttemptView[] => point.evidence.filter((a) => a.question === question && !a.cancelled);

/** When the question was last answered, or null if it never was. */
const lastAnswered = (point: KeyPointView, question: QuestionId): number | null => answers(point, question).reduce<number | null>((m, a) => (m === null || a.at > m ? a.at : m), null);

/** Whether the question has not been answered in the rules' `seenDays` before `now`. */
const unseen = (point: KeyPointView, question: QuestionId, now: number, rules: Rules): boolean => {
  const at = lastAnswered(point, question);
  return at === null || at <= now - rules.seenDays * DAY;
};

const practiceOf = (point: KeyPointView): Question[] => point.bank.filter((q) => q.type !== "transfer" && q.keyPoints.length === 1);
const transfersOf = (point: KeyPointView): Question[] => point.bank.filter((q) => q.type === "transfer");

/** How many more a key point's bank needs: practice questions (to bring its unseen ones back to the rules' `bankMin`) and a transfer case; null if it is not short. */
export function refillNeed(point: KeyPointView, now: number, rules: Rules): { practice: number; transfer: boolean } | null {
  const fresh = practiceOf(point).filter((q) => unseen(point, q.id, now, rules)).length;
  const practice = fresh < rules.refillBelow ? rules.bankMin - fresh : 0;
  const transfer = transfersOf(point).filter((q) => answers(point, q.id).length === 0).length < transferUnseen(rules);
  return practice > 0 || transfer ? { practice, transfer } : null;
}

const lowest: Record<string, number> = { gotIt: 3, mostly: 2, partly: 1, notYet: 0 };

/**
 * The key point's transfer cases that were used and failed (the lowest mark any grader gave this key point was Partly or Not
 * yet): they are spent, to be retired and replaced. A passed one stays and is simply never asked again.
 */
export function spentTransfers(point: KeyPointView): QuestionId[] {
  return transfersOf(point)
    .filter((q) =>
      answers(point, q.id).some((a) => {
        const marks = a.grades.flatMap((g) => {
          const m = g.points[point.id]?.mark;
          return m && m !== "untested" ? [lowest[m]!] : [];
        });
        return marks.length > 0 && Math.min(...marks) <= lowest["partly"]!;
      }),
    )
    .map((q) => q.id);
}

export interface Choice {
  /** Typed answers only: the key point needs its next answer typed. */
  readonly typed?: boolean;
  /** An unseen transfer case rather than a practice question. */
  readonly transfer?: boolean;
  /** Questions not to give (the one just asked, for a re-ask). */
  readonly exclude?: readonly QuestionId[];
}

/**
 * The next question for these key points of an idea. Two or more asked together get a whole-idea question if one is unseen;
 * otherwise (and for one key point) the practice question, unseen in the rules' `seenDays`, whose type and then context the key
 * point's answers used longest ago. With none unseen, the one answered longest ago.
 */
export function nextQuestion(idea: Pick<IdeaView, "keyPoints">, keyPoints: readonly KeyPointId[], now: number, rules: Rules, pick: Choice = {}): Question | null {
  const points = keyPoints.flatMap((id) => idea.keyPoints.find((k) => k.id === id) ?? []);
  const first = points[0];
  if (!first) return null;
  const skip = new Set(pick.exclude ?? []);
  if (pick.transfer) return transfersOf(first).find((q) => !skip.has(q.id) && answers(first, q.id).length === 0) ?? null;
  if (points.length > 1) {
    const wholes = idea.keyPoints.flatMap((k) => k.bank).filter((q, i, all) => q.keyPoints.length > 1 && q.form === "typed" && all.findIndex((o) => o.id === q.id) === i && !skip.has(q.id));
    const asked = (q: Question) => Math.max(-1, ...idea.keyPoints.flatMap((k) => answers(k, q.id).map((a) => a.at)));
    const fresh = wholes.filter((q) => asked(q) <= now - rules.seenDays * DAY).sort((a, b) => asked(a) - asked(b));
    if (fresh[0]) return fresh[0];
  }
  const all = practiceOf(first).filter((q) => !skip.has(q.id) && (!pick.typed || q.form === "typed"));
  const fresh = all.filter((q) => unseen(first, q.id, now, rules));
  if (fresh.length === 0) {
    return [...all].sort((a, b) => (lastAnswered(first, a.id) ?? -1) - (lastAnswered(first, b.id) ?? -1))[0] ?? null;
  }
  // When each type and context was last used for this key point, by answers to questions still in its bank.
  const byId = new Map(first.bank.map((q) => [q.id, q]));
  const typeLast = new Map<string, number>();
  const contextLast = new Map<string, number>();
  for (const a of first.evidence) {
    const q = byId.get(a.question);
    if (!q || a.cancelled) continue;
    typeLast.set(q.type, Math.max(typeLast.get(q.type) ?? -1, a.at));
    if (q.context) contextLast.set(q.context, Math.max(contextLast.get(q.context) ?? -1, a.at));
  }
  const score = (q: Question): [number, number] => [typeLast.get(q.type) ?? -1, q.context ? (contextLast.get(q.context) ?? -1) : -1];
  return fresh.map((q, i) => ({ q, i, s: score(q) })).sort((a, b) => a.s[0] - b.s[0] || a.s[1] - b.s[1] || a.i - b.i)[0]!.q;
}

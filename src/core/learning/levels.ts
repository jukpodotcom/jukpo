/**
 * Levels: what level an idea is. The one place that decides it, and what each
 * of its key points stands at.
 *
 * Hides the state machine. An idea's level is a function of its key points'
 * confirmed cold outcomes, taken in the order they happened, never of
 * `now` (time only decides what is ready, worth revisiting and remembered
 * for). Steps time a point's return; they do not make the level, so one Not
 * yet cannot drop an idea at once. Every outcome and every point's place on the
 * gap table was worked out once, in replay, with `evidence` and `schedule`.
 * - New: not opened and never answered. Learning: opened.
 * - Learned: every key point has `learnedSuccesses` confirmed cold successes (so
 *   on that many days), one of them typed.
 * - Holding: Learned, and then, every key point has a confirmed cold success
 *   after a gap of the table's Holding gap from its previous success, and one
 *   transfer case has been passed cold. So Holding is never reached on the
 *   answer that reaches Learned. An "I already know this" run that passes on a
 *   New or Learning idea makes it Holding at once.
 * - Mastered: the learner's mark, shown only on an idea that has been Holding;
 *   a Mastered idea does not drop.
 * - A drop is `dropMisses` confirmed cold Not yets on one key point, with no
 *   confirmed cold success between, after the idea reached Learned or Holding
 *   (misses before that are forgotten): one level down. That point must then
 *   succeed once more, and a Holding idea needs its long-gap success again,
 *   counted from that recovery. Partly is not a miss.
 * - Worth revisiting (on a Learned or Holding idea): a point has an unanswered
 *   confirmed miss, or is more than `revisitFactor` of its own gaps past ready.
 * - Remembered for: the least, over the key points, of the longest gap each was
 *   recalled across.
 * - A frozen idea shows the level it stood at; its answers while frozen counted
 *   for nothing, and nothing in it is ready until a new lesson.
 *
 * What a caller may rely on: the result is a pure function of the idea, the
 * rules and `now`; the level does not change with `now`.
 */
import type { IdeaView } from "../record/replay";
import type { KeyPointId } from "../ids";
import type { Mark } from "../types";
import { wouldCount } from "./cold";
import { succeeded, type Outcome } from "./evidence";
import type { Rules } from "./rules";
import { isReady, needsTyped, overdueBy, waitFor } from "./schedule";

export type Level = "new" | "learning" | "learned" | "holding" | "mastered";

export interface PointStanding {
  id: KeyPointId;
  text: string;
  /** Cold successes as the gap table counts them. */
  step: number;
  ready: boolean;
  readyAt: number | null;
  worthRevisiting: boolean;
  last: { mark: Mark; confirmed: boolean; at: number } | null;
  /** Its next question must be typed: two cold successes and none typed. */
  needsTyped: boolean;
  /** Its next question is the unseen transfer case: the idea is Learned, has passed none, and this point is at its long revisit (`holdingGapIndex`). */
  needsTransfer: boolean;
  /** How many of its own gaps past ready it is (0 until ready): ranks the ready points. */
  overdue: number;
}

export interface IdeaStanding {
  level: Level;
  worthRevisiting: boolean;
  /** ms; the weakest point's longest recalled gap. */
  rememberedFor: number | null;
  /** A reported or failed lesson: answers while it stands count for nothing. */
  frozen: boolean;
  /** "In progress · 2 cards left". */
  lesson: { cardsRead: number; cards: number } | null;
  /** Some point would take a cold answer now. */
  countsToday: boolean;
  transferPassed: boolean;
  points: PointStanding[];
}

interface P {
  succ: number;
  typed: boolean;
  long: boolean;
  misses: number;
  recover: boolean;
  lastSuccAt: number | null;
  longest: number;
}

type Item =
  | { at: number; id: string; kind: "cold"; kp: KeyPointId; outcome: Outcome; typed: boolean }
  | { at: number; id: string; kind: "transfer" }
  | { at: number; id: string; kind: "run" };

const ORDER = ["learning", "learned", "holding"] as const;

export function levelsOf(idea: IdeaView, rules: Rules, now: number): IdeaStanding {
  const frozen = idea.frozen;
  const points = idea.keyPoints;
  const holdGap = waitFor(rules.gapsDays[Math.min(rules.holdingGapIndex, rules.gapsDays.length - 1)]!, rules);

  // The stream the machine runs over: confirmed cold outcomes, transfer cases passed cold, "I already know this" runs passed.
  const stream: Item[] = [];
  const transfers = new Map<string, { at: number; ok: boolean; seen: number }>();
  const last = new Map<KeyPointId, PointStanding["last"]>();
  const awaiting = new Set<KeyPointId>();
  let answered = false;
  for (const k of points) {
    for (const a of k.evidence) {
      const o = a.outcome;
      if (o === null || a.cancelled || a.frozen) continue;
      answered = true;
      last.set(k.id, { mark: o.mark, confirmed: o.confirmed, at: a.at });
      if (a.counts !== "cold") continue;
      if (o.confirmed) stream.push({ at: a.at, id: a.id, kind: "cold", kp: k.id, outcome: o, typed: a.form === "typed" });
      if (a.form === "typed" && o.pending) awaiting.add(k.id);
      if (a.type === "transfer") {
        const t = transfers.get(a.id) ?? { at: a.at, ok: true, seen: 0 };
        t.ok &&= o.confirmed && succeeded(o.mark);
        t.seen += 1;
        transfers.set(a.id, t);
      }
    }
  }
  for (const [id, t] of transfers) if (t.ok) stream.push({ at: t.at, id, kind: "transfer" });
  for (const at of idea.passedRuns) stream.push({ at, id: `run${at}`, kind: "run" });
  stream.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));

  const state = new Map<KeyPointId, P>(points.map((k) => [k.id, { succ: 0, typed: false, long: false, misses: 0, recover: false, lastSuccAt: null, longest: 0 }]));
  const begun = idea.opened || answered || idea.cardReads.length > 0;
  let level: (typeof ORDER)[number] | "new" = begun ? "learning" : "new";
  let transfer = false;
  let everHolding = false;
  const everyPoint = (ok: (p: P) => boolean) => points.length > 0 && points.every((k) => ok(state.get(k.id)!));
  const promote = () => {
    if (level === "learning" && everyPoint((p) => p.succ >= rules.learnedSuccesses && p.typed && !p.recover)) level = "learned";
    else if (level === "learned" && transfer && everyPoint((p) => p.long && !p.recover)) level = "holding";
    else return;
    for (const p of state.values()) p.misses = 0; // a miss counts toward a drop only from the level it was made at
    if (level === "holding") everHolding = true;
  };
  for (const item of stream) {
    if (item.kind === "transfer") transfer = true;
    else if (item.kind === "run") {
      if (level === "learning") {
        for (const p of state.values()) {
          p.succ = Math.max(p.succ, rules.learnedSuccesses);
          p.typed = true;
          p.long = true;
          p.recover = false;
          p.misses = 0;
        }
        transfer = true;
        level = "holding";
        everHolding = true;
      }
    } else {
      const { kp, outcome, at, typed } = item;
      const p = state.get(kp)!;
      if (succeeded(outcome.mark)) {
        const prev = p.lastSuccAt ?? points.find((k) => k.id === kp)?.readAt ?? null;
        if (prev !== null) p.longest = Math.max(p.longest, at - prev);
        // The long-gap success counts once the idea is Learned, and not while the point is recovering from a drop.
        if (level !== "learning" && !p.recover && p.lastSuccAt !== null && at - p.lastSuccAt >= holdGap) p.long = true;
        p.succ += 1;
        if (typed) p.typed = true;
        p.misses = 0;
        p.recover = false;
        p.lastSuccAt = at;
      } else if (outcome.mark === "notYet") {
        p.misses += 1;
        if (p.misses >= rules.dropMisses && (level === "learned" || level === "holding") && !(idea.mastered && everHolding)) {
          if (level === "holding") p.long = false;
          level = ORDER[ORDER.indexOf(level) - 1]!;
          p.misses = 0;
          p.recover = true;
        }
      }
    }
    promote();
  }

  const shown: Level = level === "new" ? "new" : idea.mastered && everHolding ? "mastered" : level;
  const returns = (shown === "learning" || shown === "learned" || shown === "holding") && !frozen;
  const out = points.map((k): PointStanding => {
    const p = state.get(k.id)!;
    const overdue = returns ? overdueBy(k.track, now) : 0;
    return {
      id: k.id,
      text: k.text,
      step: k.track.step,
      ready: returns && isReady(k.track, now),
      readyAt: k.track.readyAt,
      worthRevisiting: (shown === "learned" || shown === "holding") && !frozen && (p.misses > 0 || p.recover || overdue > rules.revisitFactor),
      last: last.get(k.id) ?? null,
      needsTyped: (shown === "learning" || shown === "learned" || shown === "holding") && needsTyped(p.succ, p.typed, awaiting.has(k.id), rules),
      needsTransfer: shown === "learned" && !transfer && k.track.step >= rules.holdingGapIndex,
      overdue,
    };
  });
  const longest = points.map((k) => state.get(k.id)!.longest);

  let lesson: IdeaStanding["lesson"] = null;
  if (begun && idea.lesson && !idea.lesson.stale && idea.lesson.cards.length > 0) {
    const read = new Set(idea.cardReads.filter((r) => r.lesson === idea.lesson!.file).map((r) => r.card));
    const cardsRead = idea.lesson.cards.filter((c) => read.has(c.card)).length;
    if (cardsRead < idea.lesson.cards.length) lesson = { cardsRead, cards: idea.lesson.cards.length };
  }

  return {
    level: shown,
    worthRevisiting: out.some((p) => p.worthRevisiting),
    rememberedFor: (shown === "learned" || shown === "holding" || shown === "mastered") && longest.length > 0 && Math.min(...longest) > 0 ? Math.min(...longest) : null,
    frozen,
    lesson,
    countsToday: returns && out.some((p, i) => p.ready && wouldCount(points[i]!.track, now, rules)),
    transferPassed: transfer,
    points: out,
  };
}

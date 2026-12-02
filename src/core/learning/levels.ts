/**
 * Levels: what level an idea is. The one place that decides it, and what each
 * of its key points stands at.
 *
 * Hides the state machine. An idea's level is a function of its key points'
 * confirmed cold outcomes, taken in the order they happened, and of the gap
 * each recall survived since the point's last exposure (a first read of a
 * card that teaches it, or any answer on it: schedule.ts), never of `now`
 * (time only decides what is ready, worth revisiting, asked as the transfer
 * case and remembered for). Steps time a point's return; they do not make the
 * level, so one Not yet cannot drop an idea at once. For events in the order
 * they happened (the record's order: at one moment, by device), nothing but a
 * confirmed miss lowers a level; an earlier answer arriving late (from another
 * device, say) may, because it honestly shortens the gap a later recall
 * survived, or is the day's first answer on a point and so makes a later one
 * that day practice (cold.ts). Every outcome, survived gap and place on the
 * gap table was worked out once, in replay, with `evidence`, `cold` and
 * `schedule`.
 * - New: not opened and never answered. Learning: opened.
 * - Learned: every key point has `learnedSuccesses` confirmed cold successes
 *   (so on that many days), one of them typed, and one of them survived the
 *   table's gap at `learnedSuccesses - 1` (the 2-day gap); or, for a learner who
 *   practises daily and never leaves that gap open, `learnedDays` confirmed
 *   cold successes (so on that many days), one of them typed.
 * - Holding: Learned, one transfer case has been passed cold, and every key
 *   point has held by one of two routes:
 *   - the long gap: a confirmed cold success that survived the table's Holding
 *     gap (`holdingGapIndex`, 14 days) and had at least `learnedSuccesses - 1`
 *     confirmed successes before it (it is at least the success that made the
 *     point Learned);
 *   - steady practice: `holdingDays` confirmed cold successes in a run (the cold
 *     window puts each on a day of its own), the first and the last at least
 *     `waitFor(holdingSpanDays)` apart, with no confirmed Not yet among or after
 *     them (a Not yet starts the run again; Partly does not break it). This is
 *     the route of a learner who practises often, for whom no 14-day gap ever
 *     opens: many recalls over three weeks prove the point as well. Learned and Holding may be reached on the same
 *     answer: read on
 *   day 0, right on day 1 and right again with the transfer case on day 22 is
 *   Holding on day 22. An "I already know this" run that passes on a New or
 *   Learning idea makes it Holding at once.
 * - Mastered: the learner's mark, shown only on an idea that has been Holding;
 *   a Mastered idea does not drop.
 * - A drop is `dropMisses` confirmed cold Not yets on one key point, with no
 *   confirmed cold success between, after the idea reached Learned or Holding
 *   (misses before that are forgotten): one level down. That point must then
 *   succeed once more, and a Holding idea needs its long-gap success (or a new
 *   run of steady practice) again, after that recovery. Partly is not a miss.
 * - The transfer case is asked of a point (`needsTransfer`) while the idea is
 *   Learning or Learned and has passed none, once the point has
 *   `learnedSuccesses - 1` confirmed cold successes and its last exposure is
 *   the Holding gap behind, or its run of steady practice has met its route or
 *   is one success short of it (the run's first success `holdingSpanDays`
 *   behind): so the visit that first meets either can reach Holding.
 * - Worth revisiting (on a Learned or Holding idea): a point has an unanswered
 *   confirmed miss, is recovering from a drop, is more than `revisitFactor` of
 *   its own gaps past ready, or its last `partlyRevisit` confirmed cold answers
 *   were all Partly.
 * - Remembered for: the least, over the key points, of the longest gap a
 *   confirmed cold success of each survived.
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
import { gapDays, isReady, needsTyped, overdueBy, waitFor } from "./schedule";

export type Level = "new" | "learning" | "learned" | "holding" | "mastered";

/**
 * The coarser groups a summary counts ideas in ("2 learning · 3 holding"): not begun, under way (learning, learned),
 * and held (holding, mastered).
 */
export const levelGroup = (level: Level): "new" | "learning" | "holding" =>
  level === "holding" || level === "mastered" ? "holding" : level === "new" ? "new" : "learning";

export interface PointStanding {
  id: KeyPointId;
  text: string;
  /** The gaps of the table the point has been recalled across. */
  step: number;
  ready: boolean;
  readyAt: number | null;
  worthRevisiting: boolean;
  last: { mark: Mark; confirmed: boolean; at: number } | null;
  /** Its next question must be typed: `typedAfterUntyped` confirmed cold successes and none typed. */
  needsTyped: boolean;
  /**
   * Its next question is the unseen transfer case: the idea has passed none, and this point's last exposure is the
   * Holding gap behind.
   */
  needsTransfer: boolean;
  /** How many of its own gaps past ready it is (0 until ready): ranks the ready points. */
  overdue: number;
}

export interface IdeaStanding {
  level: Level;
  worthRevisiting: boolean;
  /** ms; the weakest point's longest survived gap. */
  rememberedFor: number | null;
  /** A reported or failed lesson: answers while it stands count for nothing. */
  frozen: boolean;
  /** "In progress · 2 cards left". */
  lesson: { cardsRead: number; cards: number } | null;
  /** Some point would take a cold answer now: it has not had its first answer today. */
  countsToday: boolean;
  transferPassed: boolean;
  points: PointStanding[];
}

interface P {
  /** Confirmed cold successes. */
  succ: number;
  typed: boolean;
  /** A confirmed cold success survived the gap before Learned (`gapsDays[learnedSuccesses - 1]`). */
  spaced: boolean;
  /** A confirmed cold success survived the Holding gap, from the point's Learned-making success on. */
  long: boolean;
  /**
   * The times of the confirmed cold successes in the current run of steady practice (since the last Not yet or drop).
   */
  run: number[];
  /** The run met Holding's second route (until a Not yet or a drop). */
  steady: boolean;
  misses: number;
  recover: boolean;
  /** Confirmed cold answers that were Partly, in a row up to now. */
  partlyRun: number;
  /** The longest gap a confirmed cold success survived. */
  longest: number;
}

type Item =
  | { at: number; id: string; kind: "cold"; kp: KeyPointId; outcome: Outcome; typed: boolean; survived: number | null }
  | { at: number; id: string; kind: "transfer" }
  | { at: number; id: string; kind: "run" };

export function levelsOf(idea: IdeaView, rules: Rules, now: number): IdeaStanding {
  const frozen = idea.frozen;
  const points = idea.keyPoints;
  const gapAt = (i: number) => waitFor(gapDays(i, rules), rules);
  const spacedGap = gapAt(rules.learnedSuccesses - 1);
  const holdGap = gapAt(rules.holdingGapIndex);
  const span = waitFor(rules.holdingSpanDays, rules);

  // The stream the machine runs over: confirmed cold outcomes, transfer cases passed cold, "I already know this" runs
  // passed.
  const stream: Item[] = [];
  const transfers = new Map<string, { at: number; ok: boolean }>();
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
      if (o.confirmed)
        stream.push({
          at: a.at,
          id: a.id,
          kind: "cold",
          kp: k.id,
          outcome: o,
          typed: a.form === "typed",
          survived: a.survived,
        });
      if (a.form === "typed" && o.pending) awaiting.add(k.id);
      if (a.type === "transfer") {
        const t = transfers.get(a.id) ?? { at: a.at, ok: true };
        t.ok &&= o.confirmed && succeeded(o.mark);
        transfers.set(a.id, t);
      }
    }
  }
  for (const [id, t] of transfers) if (t.ok) stream.push({ at: t.at, id, kind: "transfer" });
  for (const at of idea.passedRuns) stream.push({ at, id: `run${at}`, kind: "run" });
  stream.sort(
    (a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0),
  );

  const state = new Map<KeyPointId, P>(
    points.map((k) => [
      k.id,
      {
        succ: 0,
        typed: false,
        spaced: false,
        long: false,
        run: [],
        steady: false,
        misses: 0,
        recover: false,
        partlyRun: 0,
        longest: 0,
      },
    ]),
  );
  const begun = idea.opened || answered || idea.cardReads.length > 0;
  let level: "new" | "learning" | "learned" | "holding" = begun ? "learning" : "new";
  let transfer = false;
  let everHolding = false;
  const stateOf = (id: KeyPointId): P => {
    const p = state.get(id);
    if (p === undefined) throw new Error(`key point ${id} has no standing`);
    return p;
  };
  const everyPoint = (ok: (p: P) => boolean) => points.length > 0 && points.every((k) => ok(stateOf(k.id)));
  // One answer can make an idea Learned and Holding at once.
  const promote = () => {
    for (;;) {
      if (
        level === "learning" &&
        everyPoint(
          (p) => p.succ >= rules.learnedSuccesses && p.typed && (p.spaced || p.succ >= rules.learnedDays) && !p.recover,
        )
      )
        level = "learned";
      else if (level === "learned" && transfer && everyPoint((p) => (p.long || p.steady) && !p.recover))
        level = "holding";
      else return;
      for (const p of state.values()) p.misses = 0; // a miss counts toward a drop only from the level it was made at
      if (level === "holding") everHolding = true;
    }
  };
  for (const item of stream) {
    if (item.kind === "transfer") transfer = true;
    else if (item.kind === "run") {
      if (level === "learning") {
        for (const p of state.values()) {
          p.succ = Math.max(p.succ, rules.learnedSuccesses);
          p.typed = true;
          p.spaced = true;
          p.long = true;
          p.recover = false;
          p.misses = 0;
        }
        transfer = true;
        level = "holding";
        everHolding = true;
      }
    } else {
      const { kp, outcome, typed, survived } = item;
      const p = stateOf(kp);
      if (succeeded(outcome.mark)) {
        const gap = survived ?? 0;
        p.longest = Math.max(p.longest, gap);
        if (gap >= spacedGap) p.spaced = true;
        // The long-gap success counts from the Learned-making success on, and not while the point is recovering from a
        // drop.
        if (!p.recover && p.succ >= rules.learnedSuccesses - 1 && gap >= holdGap) p.long = true;
        p.succ += 1;
        if (typed) p.typed = true;
        p.run.push(item.at);
        const firstOfRun = p.run[0];
        if (firstOfRun !== undefined && p.run.length >= rules.holdingDays && item.at - firstOfRun >= span)
          p.steady = true;
        p.misses = 0;
        p.recover = false;
        p.partlyRun = 0;
      } else if (outcome.mark === "partly") p.partlyRun += 1;
      else {
        p.partlyRun = 0;
        p.misses += 1;
        // A Not yet starts the run of steady practice again.
        p.run = [];
        p.steady = false;
        if (
          p.misses >= rules.dropMisses &&
          (level === "learned" || level === "holding") &&
          !(idea.mastered && everHolding)
        ) {
          if (level === "holding") p.long = false;
          level = level === "holding" ? "learned" : "learning";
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
    const p = stateOf(k.id);
    const firstOfRun = p.run[0];
    const overdue = returns ? overdueBy(k.track, now) : 0;
    const exposed = k.track.exposedAt;
    return {
      id: k.id,
      text: k.text,
      step: k.track.step,
      ready: returns && isReady(k.track, now),
      readyAt: k.track.readyAt,
      worthRevisiting:
        (shown === "learned" || shown === "holding") &&
        !frozen &&
        (p.misses > 0 || p.recover || overdue > rules.revisitFactor || p.partlyRun >= rules.partlyRevisit),
      last: last.get(k.id) ?? null,
      needsTyped:
        (shown === "learning" || shown === "learned" || shown === "holding") &&
        needsTyped(p.succ, p.typed, awaiting.has(k.id), rules),
      needsTransfer:
        (shown === "learning" || shown === "learned") &&
        !transfer &&
        p.succ >= rules.learnedSuccesses - 1 &&
        ((exposed !== null && now - exposed >= holdGap) ||
          p.steady ||
          (firstOfRun !== undefined && p.run.length >= rules.holdingDays - 1 && now - firstOfRun >= span)),
      overdue,
    };
  });
  const longest = points.map((k) => stateOf(k.id).longest);

  let lesson: IdeaStanding["lesson"] = null;
  const current = idea.lesson;
  if (begun && current && !current.stale && current.cards.length > 0) {
    const read = new Set(idea.cardReads.filter((r) => r.lesson === current.id).map((r) => r.card));
    const cardsRead = current.cards.filter((c) => read.has(c.card)).length;
    if (cardsRead < current.cards.length) lesson = { cardsRead, cards: current.cards.length };
  }

  return {
    level: shown,
    worthRevisiting: out.some((p) => p.worthRevisiting),
    rememberedFor:
      (shown === "learned" || shown === "holding" || shown === "mastered") &&
      longest.length > 0 &&
      Math.min(...longest) > 0
        ? Math.min(...longest)
        : null,
    frozen,
    lesson,
    countsToday: returns && points.some((k) => wouldCount(k.track, now, rules)),
    transferPassed: transfer,
    points: out,
  };
}

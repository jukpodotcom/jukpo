/**
 * Levels: what level an idea is, and what each of its key points stands at. The one place that decides it.
 *
 * Hides the state machine. A level is a function of the key points' confirmed cold outcomes in the order they happened,
 * and of the gap each recall survived (schedule.ts), never of `now`: time only decides what is ready, worth revisiting,
 * asked as the transfer case and remembered for. For events in the record's order only a confirmed miss lowers a level;
 * an earlier answer arriving late (from another device) may, because it shortens a later recall's gap or makes a later
 * answer that day practice (cold.ts).
 * - New: not opened and never answered. Learning: opened.
 * - Learned: every key point has `learnedSuccesses` confirmed cold successes, one typed, one across the gap before
 *   Learned; or, for a learner who practises daily, `learnedDays` such successes, one typed.
 * - Holding: Learned, a transfer case passed cold, and every key point held by the long gap (`holdingGapIndex`) or by
 *   steady practice (`holdingDays` successes spanning `holdingSpanDays`, a Not yet restarting the run). A passed "I
 *   already know this" run makes a New or Learning idea Holding at once.
 * - Mastered: the learner's mark, shown only on an idea that has been Holding; it never drops.
 * - A drop is `dropMisses` confirmed cold Not yets on one key point with no success between, after Learned or Holding
 *   (earlier misses are forgotten): one level down, and the point must succeed again. Partly is not a miss.
 * - The transfer case is asked of a point (`needsTransfer`) once its idea could reach Holding on that visit.
 * - Worth revisiting (Learned or Holding): an unanswered confirmed miss, a recovery from a drop, a point more than
 *   `revisitFactor` of its gaps past ready, or `partlyRevisit` Partly answers in a row.
 * - A frozen idea shows the level it stood at; answers while frozen count for nothing and nothing is ready until a new
 *   lesson.
 *
 * Callers may rely on: the result is pure in the idea, the rules and `now`; the level does not change with `now`.
 */
import type { IdeaView } from "../record/replay";
import type { KeyPointId } from "../ids";
import type { Mark } from "../types";
import { wouldCount } from "./cold";
import { succeeded, type Outcome } from "./evidence";
import type { Rules } from "./rules";
import { gapDays, isReady, needsTyped, overdueBy, waitFor } from "./schedule";

export type Level = "new" | "learning" | "learned" | "holding" | "mastered";

// The coarser groups a summary counts ideas in ("2 learning · 3 holding").
export const levelGroup = (level: Level): "new" | "learning" | "holding" =>
  level === "holding" || level === "mastered" ? "holding" : level === "new" ? "new" : "learning";

export interface PointStanding {
  id: KeyPointId;
  text: string;
  step: number;
  ready: boolean;
  readyAt: number | null;
  worthRevisiting: boolean;
  last: { mark: Mark; confirmed: boolean; at: number } | null;
  needsTyped: boolean;
  /** Its next question is the unseen transfer case. */
  needsTransfer: boolean;
  /** In its own gaps past ready (0 until ready): ranks the ready points. */
  overdue: number;
}

export interface IdeaStanding {
  level: Level;
  worthRevisiting: boolean;
  /** In ms: the weakest point's longest survived gap. */
  rememberedFor: number | null;
  frozen: boolean;
  lesson: { cardsRead: number; cards: number } | null;
  countsToday: boolean;
  transferPassed: boolean;
  points: PointStanding[];
}

interface P {
  succ: number;
  typed: boolean;
  spaced: boolean;
  long: boolean;
  /** The times of the confirmed cold successes since the last Not yet or drop. */
  run: number[];
  steady: boolean;
  misses: number;
  recover: boolean;
  partlyRun: number;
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
      // A miss counts toward a drop only from the level it was made at.
      for (const p of state.values()) p.misses = 0;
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
        // The long-gap success counts from the Learned-making success on, and not during a recovery from a drop.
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

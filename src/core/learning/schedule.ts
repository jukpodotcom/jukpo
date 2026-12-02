/**
 * Schedule: when a key point comes back, and what gap a recall survived. Deterministic, no model call.
 *
 * Hides the gap table and how a point moves along it (`Track`). The gaps are minimums, never deadlines, and readiness
 * is only what the app suggests: an answer before it counts all the same (cold.ts).
 * - A "day" is the cold window (16 hours), so a gap of N days is N × 24 h less the 8 h the window leaves.
 * - An exposure is a first read of a card that teaches the point, or any answer on it that was not cancelled. A recall
 *   survived the time since the last exposure before it; a point never exposed survived nothing (null).
 * - A success (Got it or Mostly) moves the step up when it proves the current step's gap, and up to Holding's step at
 *   once below it. Before `learnedSuccesses` successes the step is at most the successes. An early success never
 *   postpones a point.
 * - Partly holds the step; Not yet steps back one; either brings the point back after `retryDays`.
 * - A passed "I already know this" run puts a point with fewer than the Learned successes at Holding's step and counts
 *   it as having them.
 * - A point never read and never answered has no readiness (`readyAt` null) and nothing is held against its first cold
 *   answer.
 *
 * Callers may rely on: every function is pure and returns a new Track; `advance` and `expose` are applied in the order
 * of events; a practice answer moves nothing but the exposure, except that a stated error brings the point back within
 * a retry.
 */
import type { AttemptCounts, Mark } from "../types";
import { succeeded } from "./evidence";
import type { Rules } from "./rules";

export const DAY_MS = 86_400_000;

export interface Track {
  readonly step: number;
  readonly successes: number;
  readonly lastColdAt: number | null;
  readonly exposedAt: number | null;
  /** Null when the point is not on the schedule. */
  readonly readyAt: number | null;
  /** The nominal wait `readyAt` was set with, in ms; ranks are measured against it. */
  readonly gapMs: number;
}

export const waitFor = (days: number, rules: Rules): number =>
  Math.max(0, days * DAY_MS - (DAY_MS - rules.coldWindowHours * 3_600_000));

export function gapDays(step: number, rules: Rules): number {
  const days = rules.gapsDays[Math.min(Math.max(step, 0), rules.gapsDays.length - 1)];
  if (days === undefined) throw new Error("the rules have no gaps");
  return days;
}
const gapMsOf = (step: number, rules: Rules): number => gapDays(step, rules) * DAY_MS;

export function start(firstRead: number | null, rules: Rules): Track {
  return {
    step: 0,
    successes: 0,
    lastColdAt: null,
    exposedAt: null,
    readyAt: firstRead === null ? null : firstRead + waitFor(gapDays(0, rules), rules),
    gapMs: gapMsOf(0, rules),
  };
}

export const expose = (t: Track, at: number): Track =>
  t.exposedAt !== null && t.exposedAt >= at ? t : { ...t, exposedAt: at };

export const survivedAt = (t: Track, at: number): number | null => (t.exposedAt === null ? null : at - t.exposedAt);

interface Answer {
  readonly at: number;
  readonly counts: AttemptCounts;
  /** `Outcome.timing`; null while the answer has no grade for this point. */
  readonly timing: Mark | null;
  readonly error: boolean;
}

const retry = (t: Track, at: number, rules: Rules): Track => ({
  ...t,
  readyAt: at + waitFor(rules.retryDays, rules),
  gapMs: rules.retryDays * DAY_MS,
});

function stepAfter(t: Track, survived: number | null, successes: number, rules: Rules): number {
  const proved = survived === null ? 0 : rules.gapsDays.filter((d) => waitFor(d, rules) <= survived).length;
  let step = t.step;
  if (proved > t.step)
    step = t.step >= rules.holdingGapIndex ? t.step + 1 : Math.max(t.step + 1, Math.min(proved, rules.holdingGapIndex));
  return successes < rules.learnedSuccesses ? Math.min(step, successes) : step;
}

export function advance(t: Track, a: Answer, rules: Rules): Track {
  return expose(move(t, a, rules), a.at);
}

function move(t: Track, a: Answer, rules: Rules): Track {
  // Not graded yet: it still uses up the day.
  if (a.counts === "cold" && a.timing === null) return { ...t, lastColdAt: a.at };
  if (a.counts !== "cold" || a.timing === null) {
    // Practice moves nothing, except that a stated error brings the point back within a retry.
    const soon = a.at + waitFor(rules.retryDays, rules);
    return a.error && (t.readyAt === null || soon < t.readyAt) ? retry(t, a.at, rules) : t;
  }
  if (succeeded(a.timing)) {
    const successes = t.successes + 1;
    const step = stepAfter(t, survivedAt(t, a.at), successes, rules);
    // An early success never postpones the return.
    if (step === t.step && t.readyAt !== null && t.readyAt > a.at) return { ...t, successes, lastColdAt: a.at };
    return {
      ...t,
      step,
      successes,
      lastColdAt: a.at,
      readyAt: a.at + waitFor(gapDays(step, rules), rules),
      gapMs: gapMsOf(step, rules),
    };
  }
  return retry({ ...t, step: a.timing === "notYet" ? Math.max(0, t.step - 1) : t.step, lastColdAt: a.at }, a.at, rules);
}

export function knownAt(t: Track, at: number, rules: Rules): Track {
  if (t.successes >= rules.learnedSuccesses) return t;
  const step = Math.max(t.step, rules.holdingGapIndex);
  return {
    ...t,
    step,
    successes: rules.learnedSuccesses,
    lastColdAt: at,
    readyAt: at + waitFor(gapDays(step, rules), rules),
    gapMs: gapMsOf(step, rules),
  };
}

export const isReady = (t: Track, now: number): boolean => t.readyAt !== null && now >= t.readyAt;

export const overdueBy = (t: Track, now: number): number =>
  t.readyAt === null || now <= t.readyAt ? 0 : (now - t.readyAt) / t.gapMs;

export const needsTyped = (successes: number, typed: boolean, awaiting: boolean, rules: Rules): boolean =>
  successes >= rules.typedAfterUntyped && !typed && !awaiting;

/** Overdue in its own gaps, weighted by how many ideas build on it. */
export const rankOf = (overdue: number, builtOnBy: number): number => overdue * (1 + builtOnBy);

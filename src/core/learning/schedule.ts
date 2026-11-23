/**
 * Schedule: when a key point comes back, and what to ask first. The one place
 * that decides "when does this point come back?" (and, with it, which ready
 * point ranks first and when its next question must be typed). Deterministic,
 * no model call, no fitted model.
 *
 * Hides the gap table and how a point moves along it. A `Track` is one key
 * point's place on the table: its step (cold successes as the table counts
 * them), when it was last answered cold, and from when it is ready. The gaps
 * are minimums, never deadlines: a point is ready once its gap has passed and
 * stays ready.
 * - A "day" is the cold window (16 hours), so a gap of N days has passed after
 *   N × 24 h less the 8 h the window leaves (a 1-day gap is 16 h). This is the
 *   one day-rule: `cold.ts` asks it whether an answer is early.
 * - A success (Got it or Mostly) takes one step; after a gap that covers the
 *   next step's gap too, two (never more).
 * - Partly holds the step; Not yet steps back one. Either brings the point back
 *   after `retryDays`.
 * - A passed "I already know this" run takes a point that is not yet Learned to Holding's step.
 * - A point never read and never answered has no readiness (`readyAt` null):
 *   it is not on the schedule, and nothing is held against its first cold answer.
 *
 * What a caller may rely on: every function is pure and returns a new Track;
 * `advance` is applied to a point's answers in the order of events; a practice
 * answer moves nothing except that a stated error brings the point back within
 * a retry.
 */
import type { Mark } from "../types";
import { succeeded } from "./evidence";
import type { Rules } from "./rules";

export const DAY_MS = 86_400_000;

export interface Track {
  /** Cold successes as the gap table counts them (a late return may count for two). */
  readonly step: number;
  /** The last cold answer, or null. */
  readonly lastColdAt: number | null;
  /** The lesson was read (or the first answer given) at this time, or null if neither. */
  readonly anchor: number | null;
  /** The point is ready from here; null when it is not on the schedule. */
  readonly readyAt: number | null;
  /** The nominal wait `readyAt` was set with, in ms: what "twice its gap" and a rank are measured against. */
  readonly gapMs: number;
}

/** How long until a gap of `days` has passed: the days, less what the cold window's "day" is short of 24 hours. */
export const waitFor = (days: number, rules: Rules): number => Math.max(0, days * DAY_MS - (DAY_MS - rules.coldWindowHours * 3_600_000));

const gapDays = (step: number, rules: Rules): number => rules.gapsDays[Math.min(Math.max(step, 0), rules.gapsDays.length - 1)]!;
/** The nominal wait after `step` cold successes, in ms. */
export const gapMsOf = (step: number, rules: Rules): number => gapDays(step, rules) * DAY_MS;

/** A point whose lesson was read at `anchor` (null: never read). */
export function start(anchor: number | null, rules: Rules): Track {
  return { step: 0, lastColdAt: null, anchor, readyAt: anchor === null ? null : anchor + waitFor(gapDays(0, rules), rules), gapMs: gapMsOf(0, rules) };
}

export interface Answer {
  readonly at: number;
  readonly counts: "cold" | "practice";
  /** The mark that times the return (`Outcome.timing`); null while the answer has no grade for this point. */
  readonly timing: Mark | null;
  /** The answer stated an error about this point. */
  readonly error: boolean;
}

const retry = (t: Track, at: number, rules: Rules): Track => ({ ...t, readyAt: at + waitFor(rules.retryDays, rules), gapMs: rules.retryDays * DAY_MS });

/** The track after one more answer on the point. */
export function advance(t: Track, a: Answer, rules: Rules): Track {
  if (a.counts === "cold" && a.timing === null) return { ...t, lastColdAt: a.at }; // not graded yet: it still uses up the day
  if (a.counts !== "cold" || a.timing === null) {
    // Practice moves nothing, except that a stated error brings the point back within a retry.
    const soon = a.at + waitFor(rules.retryDays, rules);
    return a.error && (t.readyAt === null || soon < t.readyAt) ? retry(t, a.at, rules) : t;
  }
  if (succeeded(a.timing)) {
    const base = t.lastColdAt ?? t.anchor;
    const double = base !== null && a.at - base >= waitFor(gapDays(t.step, rules) + gapDays(t.step + 1, rules), rules);
    const step = t.step + (double ? 2 : 1);
    return { ...t, step, lastColdAt: a.at, readyAt: a.at + waitFor(gapDays(step, rules), rules), gapMs: gapMsOf(step, rules) };
  }
  return retry({ ...t, step: a.timing === "notYet" ? Math.max(0, t.step - 1) : t.step, lastColdAt: a.at }, a.at, rules);
}

/** A passed "I already know this" run at `at`: the point is at Holding's step (the 14-day gap), and comes back after it. Only a point not yet Learned (fewer successes than Learned needs) is moved. */
export function knownAt(t: Track, at: number, rules: Rules): Track {
  if (t.step >= rules.learnedSuccesses) return t;
  const step = Math.max(t.step, rules.holdingGapIndex);
  return { ...t, step, lastColdAt: at, anchor: t.anchor ?? at, readyAt: at + waitFor(gapDays(step, rules), rules), gapMs: gapMsOf(step, rules) };
}

/** Ready now: the gap has passed. A point not on the schedule is not ready. */
export const isReady = (t: Track, now: number): boolean => t.readyAt !== null && now >= t.readyAt;

/** How far past ready the point is, in its own gaps (0 until ready). */
export const overdueBy = (t: Track, now: number): number => (t.readyAt === null || now <= t.readyAt ? 0 : (now - t.readyAt) / t.gapMs);

/** Its next question must be typed: `typedAfterUntyped` confirmed successes and none typed, nor one waiting for its grade. */
export const needsTyped = (successes: number, typed: boolean, awaiting: boolean, rules: Rules): boolean => successes >= rules.typedAfterUntyped && !typed && !awaiting;

/** A ready point's rank: (time since ready ÷ its gap) × (1 + the ideas that build on its idea). */
export const rankOf = (overdue: number, builtOnBy: number): number => overdue * (1 + builtOnBy);

/** The ready backlog in minutes, for the planner: a typed question or a tap each. */
export const minutesFor = (ready: readonly { needsTyped: boolean }[], rules: Rules): number =>
  Math.ceil(ready.reduce((sum, p) => sum + (p.needsTyped ? rules.secondsPer.typed : rules.secondsPer.tap), 0) / 60);

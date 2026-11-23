/**
 * Schedule: when a key point comes back. The one place that decides "when
 * does this point come back?". Deterministic, no model call, no fitted model.
 *
 * Hides the gap table and how a point moves along it. A `Track` is one key
 * point's place on the table: its step (cold successes as the table counts
 * them), when it was last answered cold, and from when it is ready. The gaps
 * are minimums, never deadlines: a point is ready once its gap has passed and
 * stays ready.
 * - A success (Got it or Mostly) takes one step; after a gap that covers the
 *   next step's gap too, two (never more).
 * - Partly holds the step and brings the point back in a day; Not yet steps
 *   back one and brings it back in a day.
 * - A point never read and never answered has no readiness (`readyAt` null):
 *   it is not on the schedule, and nothing is held against its first cold answer.
 *
 * What a caller may rely on: every function is pure and returns a new Track;
 * `advance` is applied to a point's answers in the order of events; a practice
 * answer moves nothing except that a stated error brings the point back within
 * a day.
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
  /** The wait `readyAt` was set with, in ms: what "twice its gap" and a rank are measured against. */
  readonly gapMs: number;
}

/** How soon a point that was Partly, Not yet or stated wrong comes back, in ms. */
const retryMs = (rules: Rules): number => rules.retryDays * DAY_MS;

/** The wait after `step` cold successes, in ms. */
export const gapMsOf = (step: number, rules: Rules): number => rules.gapsDays[Math.min(Math.max(step, 0), rules.gapsDays.length - 1)]! * DAY_MS;

/** A point whose lesson was read at `anchor` (null: never read). */
export function start(anchor: number | null, rules: Rules): Track {
  const gapMs = gapMsOf(0, rules);
  return { step: 0, lastColdAt: null, anchor, readyAt: anchor === null ? null : anchor + gapMs, gapMs };
}

export interface Answer {
  readonly at: number;
  readonly counts: "cold" | "practice";
  /** The mark that times the return (`Outcome.timing`); null while the answer has no grade for this point. */
  readonly timing: Mark | null;
  /** The answer stated an error about this point. */
  readonly error: boolean;
}

/** The track after one more answer on the point. */
export function advance(t: Track, a: Answer, rules: Rules): Track {
  if (a.counts === "cold" && a.timing === null) return { ...t, lastColdAt: a.at }; // not graded yet: it still uses up the day
  if (a.counts !== "cold" || a.timing === null) {
    // Practice moves nothing, except that a stated error brings the point back within a day.
    const soon = a.at + retryMs(rules);
    return a.error && (t.readyAt === null || soon < t.readyAt) ? { ...t, readyAt: soon, gapMs: retryMs(rules) } : t;
  }
  if (succeeded(a.timing)) {
    const base = t.lastColdAt ?? t.anchor;
    const elapsed = base === null ? 0 : a.at - base;
    const double = base !== null && elapsed >= gapMsOf(t.step, rules) + gapMsOf(t.step + 1, rules);
    const step = t.step + (double ? 2 : 1);
    const gapMs = gapMsOf(step, rules);
    return { ...t, step, lastColdAt: a.at, readyAt: a.at + gapMs, gapMs };
  }
  const step = a.timing === "notYet" ? Math.max(0, t.step - 1) : t.step;
  return { ...t, step, lastColdAt: a.at, readyAt: a.at + retryMs(rules), gapMs: retryMs(rules) };
}

/** Ready now: the gap has passed. A point not on the schedule is not ready. */
export const isReady = (t: Track, now: number): boolean => t.readyAt !== null && now >= t.readyAt;

/** How far past ready the point is, in its own gaps (0 until ready). */
export const overdueBy = (t: Track, now: number): number => (t.readyAt === null || now <= t.readyAt ? 0 : (now - t.readyAt) / t.gapMs);

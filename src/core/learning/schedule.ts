/**
 * Schedule: when a key point comes back, and what to ask first. The one place
 * that decides "when does this point come back?" and "what gap did this
 * recall survive?" (and, with them, which ready point ranks first and when its
 * next question must be typed). Deterministic, no model call, no fitted model.
 *
 * Hides the gap table and how a point moves along it. A `Track` is one key
 * point's place on the table: its step (the gaps it has been recalled
 * across), its cold successes, its last cold answer, its last exposure, and
 * from when it is ready. The gaps are minimums, never deadlines: a point is
 * ready once its gap has passed and stays ready.
 * - A "day" is the cold window (16 hours), so a gap of N days has passed after
 *   N × 24 h less the 8 h the window leaves (a 1-day gap is 16 h). Readiness is
 *   only what the app suggests: an answer before it counts all the same (cold.ts),
 *   for the gap it survived.
 * - An exposure is a first read of a card that teaches the point, or any
 *   answer on it that was not cancelled (cold or practice, frozen or not). A
 *   recall survived the time since the point's last exposure before it (a card
 *   read at or before the answer's time is before it); a point never exposed
 *   survived nothing (null).
 * - A success (Got it or Mostly) proves every gap of the table it survived.
 *   It moves the step up when it proves the current step's gap: by one past
 *   Holding's step (`holdingGapIndex`), and up to Holding's step at once below
 *   it, so a late return is credited with the gaps it survived. Before
 *   `learnedSuccesses` successes the step is at most the successes, so one
 *   recall never lands a point at the long gap. A success that survived less
 *   than its step's gap (an early one, or one after practice) keeps the step and
 *   does not move the suggested return later: it stays when it is still ahead,
 *   and only one already past starts the step's gap again from this answer. An
 *   early success never postpones a point.
 * - Partly holds the step; Not yet steps back one, early or not. Either brings
 *   the point back after `retryDays`.
 * - The next return is measured from the cold answer.
 * - A passed "I already know this" run takes a point with fewer successes than Learned needs to Holding's step and
 * counts it as
 *   having those successes, so the cap above leaves it there: its next right answer does not move it down to the step
 *   of the successes.
 * - A point never read and never answered has no readiness (`readyAt` null):
 *   it is not on the schedule, and nothing is held against its first cold answer.
 *
 * What a caller may rely on: every function is pure and returns a new Track;
 * `advance` and `expose` are applied to a point's answers in the order of
 * events; a practice answer moves nothing but the exposure, except that a
 * stated error brings the point back within a retry.
 */
import type { AttemptCounts, Mark } from "../types";
import { succeeded } from "./evidence";
import type { Rules } from "./rules";

export const DAY_MS = 86_400_000;

export interface Track {
  /** The gaps of the table the point has been recalled across: where its next gap is read. */
  readonly step: number;
  /** Cold successes, by the mark that times the return. */
  readonly successes: number;
  /** The last cold answer, or null. */
  readonly lastColdAt: number | null;
  /** The last exposure (a first read of a card teaching the point, or an answer on it), or null if none. */
  readonly exposedAt: number | null;
  /** The point is ready from here; null when it is not on the schedule. */
  readonly readyAt: number | null;
  /** The nominal wait `readyAt` was set with, in ms: what "twice its gap" and a rank are measured against. */
  readonly gapMs: number;
}

/** How long until a gap of `days` has passed: the days, less what the cold window's "day" is short of 24 hours. */
export const waitFor = (days: number, rules: Rules): number =>
  Math.max(0, days * DAY_MS - (DAY_MS - rules.coldWindowHours * 3_600_000));

/** The days to wait after `step`, the last gap for any step beyond the rules' list. */
export function gapDays(step: number, rules: Rules): number {
  const days = rules.gapsDays[Math.min(Math.max(step, 0), rules.gapsDays.length - 1)];
  if (days === undefined) throw new Error("the rules have no gaps");
  return days;
}
/** The nominal wait after `step`, in ms. */
const gapMsOf = (step: number, rules: Rules): number => gapDays(step, rules) * DAY_MS;

/** A point whose lesson was first read at `firstRead` (null: never read), before any exposure is folded in. */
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

/** The point was exposed at `at` (a card that teaches it read, or an answer on it). */
export const expose = (t: Track, at: number): Track =>
  t.exposedAt !== null && t.exposedAt >= at ? t : { ...t, exposedAt: at };

/** The gap a recall at `at` survived: the time since the point's last exposure, or null if it had none. */
export const survivedAt = (t: Track, at: number): number | null => (t.exposedAt === null ? null : at - t.exposedAt);

interface Answer {
  readonly at: number;
  readonly counts: AttemptCounts;
  /** The mark that times the return (`Outcome.timing`); null while the answer has no grade for this point. */
  readonly timing: Mark | null;
  /** The answer stated an error about this point. */
  readonly error: boolean;
}

const retry = (t: Track, at: number, rules: Rules): Track => ({
  ...t,
  readyAt: at + waitFor(rules.retryDays, rules),
  gapMs: rules.retryDays * DAY_MS,
});

/** The step after a success that survived `survived` ms, the point's `successes`-th. */
function stepAfter(t: Track, survived: number | null, successes: number, rules: Rules): number {
  const proved = survived === null ? 0 : rules.gapsDays.filter((d) => waitFor(d, rules) <= survived).length;
  let step = t.step;
  if (proved > t.step)
    step = t.step >= rules.holdingGapIndex ? t.step + 1 : Math.max(t.step + 1, Math.min(proved, rules.holdingGapIndex));
  return successes < rules.learnedSuccesses ? Math.min(step, successes) : step;
}

/** The track after one more answer on the point (which is also an exposure). */
export function advance(t: Track, a: Answer, rules: Rules): Track {
  return expose(move(t, a, rules), a.at);
}

function move(t: Track, a: Answer, rules: Rules): Track {
  // not graded yet: it still uses up the day
  if (a.counts === "cold" && a.timing === null) return { ...t, lastColdAt: a.at };
  if (a.counts !== "cold" || a.timing === null) {
    // Practice moves nothing, except that a stated error brings the point back within a retry.
    const soon = a.at + waitFor(rules.retryDays, rules);
    return a.error && (t.readyAt === null || soon < t.readyAt) ? retry(t, a.at, rules) : t;
  }
  if (succeeded(a.timing)) {
    const successes = t.successes + 1;
    const step = stepAfter(t, survivedAt(t, a.at), successes, rules);
    // The step kept and its return still ahead: the return stays where it was (an early success never postpones it).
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

/**
 * A passed "I already know this" run at `at`: the point is at Holding's step (the 14-day gap), and comes back after it.
 * Only a point with fewer successes than Learned needs is moved.
 */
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

/** Ready now: the gap has passed. A point not on the schedule is not ready. */
export const isReady = (t: Track, now: number): boolean => t.readyAt !== null && now >= t.readyAt;

/** How far past ready the point is, in its own gaps (0 until ready). */
export const overdueBy = (t: Track, now: number): number =>
  t.readyAt === null || now <= t.readyAt ? 0 : (now - t.readyAt) / t.gapMs;

/**
 * Its next question must be typed: `typedAfterUntyped` confirmed successes and none typed, nor one waiting for its
 * grade.
 */
export const needsTyped = (successes: number, typed: boolean, awaiting: boolean, rules: Rules): boolean =>
  successes >= rules.typedAfterUntyped && !typed && !awaiting;

/** A ready point's rank: (time since ready ÷ its gap) × (1 + the ideas that build on its idea). */
export const rankOf = (overdue: number, builtOnBy: number): number => overdue * (1 + builtOnBy);

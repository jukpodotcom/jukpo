/**
 * Cold: is this answer cold evidence? The one place that decides it, for the
 * device that is answering (its claim) and for replay (the claim corrected),
 * so every device agrees on every answer.
 *
 * Hides the rule. An answer is the first attempt at a key point in a day, and
 * only that is evidence. It is practice when any of these holds:
 * - the device says so (notes were open, a refresher came just before, it is
 *   a re-ask, it was in the lesson): what only the device knows;
 * - the answer was cancelled by a reported error, or the idea's evidence is
 *   frozen until a new lesson;
 * - it was a guessed tap, or a tap whose question was answered in the last
 *   21 days (`seenDays`);
 * - the point was answered cold within the last 16 hours (`coldWindowHours`):
 *   answers at 23:50 and 00:10 are one day;
 * - the point is not ready yet (its gap has not passed);
 * - a grade says the answer left the point out (untested).
 *
 * What a caller may rely on: `judge` and `foldPoint` are pure. `foldPoint` takes
 * one key point's answers in the order of events and, because each verdict
 * depends on the cold answers before it, gives the same verdicts on every
 * device that holds the same events.
 */
import type { AttemptInput } from "../types";
import type { Outcome } from "./evidence";
import type { Rules } from "./rules";
import { advance, DAY_MS, isReady, start, type Track } from "./schedule";

export type ColdWhy = NonNullable<AttemptInput["why"]>;

export interface Verdict {
  readonly counts: "cold" | "practice";
  /** Why it is practice, when the rule can say (a cancelled or frozen answer has no reason of its own). */
  readonly why?: ColdWhy;
}

/** Everything the rule asks of one answer on one key point. */
export interface ColdFacts {
  readonly at: number;
  readonly form: "tap" | "typed";
  /** The device's claim, and the reason it gave if it claimed practice. */
  readonly claimed: "cold" | "practice";
  readonly claimedWhy?: ColdWhy;
  readonly cancelled: boolean;
  /** The idea's evidence is on hold until a new lesson. */
  readonly frozen: boolean;
  readonly guessing: boolean;
  /** When this question was last answered before, on any device (a skipped question is not seen); null if never. */
  readonly seenAt: number | null;
  /** Whether the answer says anything about the point. */
  readonly speaksTo: boolean;
}

const PRACTICE = (why?: ColdWhy): Verdict => (why ? { counts: "practice", why } : { counts: "practice" });

/** Whether an answer with these facts is cold, given the point's track so far. */
export function judge(f: ColdFacts, track: Track, rules: Rules): Verdict {
  if (f.cancelled || f.frozen || !f.speaksTo) return PRACTICE();
  if (f.claimed === "practice") return PRACTICE(f.claimedWhy);
  if (f.guessing) return PRACTICE("guessing");
  if (f.form === "tap" && f.seenAt !== null && f.at - f.seenAt <= rules.seenDays * DAY_MS) return PRACTICE("seenRecently");
  if (track.lastColdAt !== null && Math.abs(f.at - track.lastColdAt) <= rules.coldWindowHours * 3_600_000) return PRACTICE("notFirstToday");
  if (track.readyAt !== null && !isReady(track, f.at)) return PRACTICE("notReady");
  return { counts: "cold" };
}

/** One answer on a key point: its facts and what it says about the point. */
export interface PointAnswer extends Omit<ColdFacts, "frozen" | "speaksTo"> {
  readonly outcome: Outcome | null;
  /** A grade says the answer left this point out ("untested"): not an attempt at it. An answer with no grade yet is not left out. */
  readonly leftOut: boolean;
}

/**
 * The verdicts for one key point's answers, in the order of events, and the track it ends on.
 * `anchor` is when the point's lesson was first read, or null.
 */
export function foldPoint(answers: readonly PointAnswer[], anchor: number | null, frozen: boolean, rules: Rules): { verdicts: Verdict[]; track: Track } {
  let track = start(anchor, rules);
  const verdicts: Verdict[] = [];
  for (const a of answers) {
    const v = judge({ ...a, frozen, speaksTo: !a.leftOut }, track, rules);
    verdicts.push(v);
    // A cancelled answer never happened; a frozen idea's answers are on hold, so neither moves the point.
    if (!a.cancelled && !frozen) track = advance(track, { at: a.at, counts: v.counts, timing: a.outcome?.timing ?? null, error: a.outcome?.error ?? false }, rules);
  }
  return { verdicts, track };
}

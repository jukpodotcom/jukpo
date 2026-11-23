/**
 * Cold: is this answer cold evidence? The one place that decides it, for the
 * device that is answering (its claim) and for replay (the claim corrected),
 * so every device agrees on every answer.
 *
 * Hides the rule. An answer is the first attempt at a key point in a day, and
 * only that is evidence. It is practice when any of these holds:
 * - the device says so for a reason only it knows (notes were open, a refresher
 *   came just before, it is a re-ask, it was in the lesson). A claim of practice
 *   for a reason the record can work out (not ready, not the first today, seen
 *   recently, guessing) is not kept: it is worked out again;
 * - the answer was cancelled by a reported error, or the idea's lesson it
 *   was given on is blamed (frozen);
 * - it was a guessed tap, or a tap whose question was answered in the last
 *   21 days (`seenDays`);
 * - the point was answered cold within the last 16 hours (`coldWindowHours`):
 *   answers at 23:50 and 00:10 are one day;
 * - the point is not ready yet (its gap has not passed: see schedule.ts);
 * - a grade says the answer left the point out (untested).
 *
 * What a caller may rely on: `judge`, `wouldCount` and `foldPoint` are pure.
 * `foldPoint` takes one key point's answers in the order of events and,
 * because each verdict depends on the cold answers before it, gives the same
 * verdicts on every device that holds the same events.
 */
import type { AttemptInput } from "../types";
import type { Outcome } from "./evidence";
import type { Rules } from "./rules";
import { advance, isReady, knownAt, start, type Track } from "./schedule";

export type ColdWhy = NonNullable<AttemptInput["why"]>;

/** The reasons only the device can know. */
const DEVICE_ONLY: ReadonlySet<ColdWhy> = new Set(["notesOpen", "afterRefresher", "reAsk", "inLesson"]);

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
  /** The lesson the idea showed when this was answered is blamed. */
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
  if (f.claimed === "practice" && (f.claimedWhy === undefined || DEVICE_ONLY.has(f.claimedWhy))) return PRACTICE(f.claimedWhy);
  if (f.guessing) return PRACTICE("guessing");
  if (f.form === "tap" && f.seenAt !== null && f.at - f.seenAt <= rules.seenDays * 86_400_000) return PRACTICE("seenRecently");
  if (track.lastColdAt !== null && Math.abs(f.at - track.lastColdAt) <= rules.coldWindowHours * 3_600_000) return PRACTICE("notFirstToday");
  if (track.readyAt !== null && !isReady(track, f.at)) return PRACTICE("notReady");
  return { counts: "cold" };
}

/** Whether the point would take a cold answer at `now` (an unseen tap or a typed answer, not guessed). */
export const wouldCount = (track: Track, now: number, rules: Rules): boolean =>
  judge({ at: now, form: "typed", claimed: "cold", cancelled: false, frozen: false, guessing: false, seenAt: null, speaksTo: true }, track, rules).counts === "cold";

/** One answer on a key point: its facts and what it says about the point. */
export interface PointAnswer extends Omit<ColdFacts, "speaksTo"> {
  readonly outcome: Outcome | null;
  /** A grade says the answer left this point out ("untested"): not an attempt at it. An answer with no grade yet is not left out. */
  readonly leftOut: boolean;
}
/** A passed "I already know this" run, closing here in the order of events. */
export interface RunPassed {
  readonly passed: true;
  readonly at: number;
}

/**
 * The verdicts for one key point's answers (null for a run marker), in the order of events, and the track it ends on.
 * `anchor` is when the point's lesson was first read, or null.
 */
export function foldPoint(items: readonly (PointAnswer | RunPassed)[], anchor: number | null, rules: Rules): { verdicts: (Verdict | null)[]; track: Track } {
  let track = start(anchor, rules);
  const verdicts: (Verdict | null)[] = [];
  for (const a of items) {
    if ("passed" in a) {
      track = knownAt(track, a.at, rules);
      verdicts.push(null);
      continue;
    }
    const v = judge({ ...a, speaksTo: !a.leftOut }, track, rules);
    verdicts.push(v);
    // A cancelled answer never happened, and a frozen one is on hold: neither moves the point.
    if (!a.cancelled && !a.frozen) track = advance(track, { at: a.at, counts: v.counts, timing: a.outcome?.timing ?? null, error: a.outcome?.error ?? false }, rules);
  }
  return { verdicts, track };
}

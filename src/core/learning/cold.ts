/**
 * Cold: is this answer cold evidence? The one place that decides it, for the
 * device that is answering (its claim) and for replay (the claim corrected),
 * so every device agrees on every answer.
 *
 * Hides the rule. The first answer on a key point in a day is evidence, for the
 * gap it survived (schedule.ts), however early it comes: the gap table decides
 * only what the app suggests (what is ready, how it ranks, what is worth
 * revisiting), never what counts, so practising more never costs progress. An
 * answer is practice when any of these holds:
 * - the device says so for a reason only it knows (notes were open, it is a
 *   re-ask, it was in the lesson; older records also say a refresher came just
 *   before, and are read the same). A claim of practice
 *   for a reason the record can work out (not the first today, seen recently,
 *   guessing; and, in older records, "not ready", which no longer makes an answer
 *   practice) is not kept: it is worked out again;
 * - the answer was cancelled by a reported error, or the idea's lesson it
 *   was given on is blamed (frozen);
 * - it was a guessed tap, or a tap whose question is still seen (answered in
 *   the last 21 days, `seenDays`: bank.ts `stillSeen`, the one reading of it);
 * - the point was answered cold within the last 16 hours (`coldWindowHours`):
 *   answers at 23:50 and 00:10 are one day;
 * - a grade says the answer left the point out (untested).
 *
 * An answer is an exposure of every key point it names, even one a grade leaves
 * out: a typed question that names a key point shows a good answer covering it,
 * so the point was seen, and the next recall survives the gap from here.
 *
 * What a caller may rely on: `judge`, `wouldCount` and `foldPoint` are pure.
 * `foldPoint` takes one key point's answers in the order of events and,
 * because each verdict depends on the cold answers before it, gives the same
 * verdicts on every device that holds the same events. It is also where a
 * point's exposures (its cards' first reads and its answers) are folded into
 * its track. Who decides what of a point's track: replay (record/replay.ts)
 * says which reads are first reads of a card that teaches it; `foldPoint` only
 * orders reads and answers and applies them; schedule.ts holds the rules
 * (what an exposure is, what gap a recall survived, how the step moves).
 */
import type { AttemptCounts, AttemptInput } from "../types";
import { stillSeen } from "./bank";
import type { Outcome } from "./evidence";
import type { Rules } from "./rules";
import { advance, expose, knownAt, start, survivedAt, type Track } from "./schedule";

export type ColdWhy = NonNullable<AttemptInput["why"]>;

/** The reasons only the device can know. */
const DEVICE_ONLY: ReadonlySet<ColdWhy> = new Set(["notesOpen", "afterRefresher", "reAsk", "inLesson"]);

interface Verdict {
  readonly counts: AttemptCounts;
  /** Why it is practice, when the rule can say (a cancelled or frozen answer has no reason of its own). */
  readonly why?: ColdWhy;
}

/** Everything the rule asks of one answer on one key point. */
interface ColdFacts {
  readonly at: number;
  readonly form: "tap" | "typed";
  /** The device's claim, and the reason it gave if it claimed practice. */
  readonly claimed: AttemptCounts;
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
  if (f.claimed === "practice" && (f.claimedWhy === undefined || DEVICE_ONLY.has(f.claimedWhy)))
    return PRACTICE(f.claimedWhy);
  if (f.guessing) return PRACTICE("guessing");
  if (f.form === "tap" && stillSeen(f.seenAt, f.at, rules)) return PRACTICE("seenRecently");
  if (track.lastColdAt !== null && Math.abs(f.at - track.lastColdAt) <= rules.coldWindowHours * 3_600_000)
    return PRACTICE("notFirstToday");
  return { counts: "cold" };
}

/**
 * Whether the point would take a cold answer at `now` (an unseen tap or a typed answer, not guessed): it has not had
 * one today.
 */
export const wouldCount = (track: Track, now: number, rules: Rules): boolean =>
  judge(
    {
      at: now,
      form: "typed",
      claimed: "cold",
      cancelled: false,
      frozen: false,
      guessing: false,
      seenAt: null,
      speaksTo: true,
    },
    track,
    rules,
  ).counts === "cold";

/** One answer on a key point: its facts and what it says about the point. */
export interface PointAnswer extends Omit<ColdFacts, "speaksTo"> {
  readonly outcome: Outcome | null;
  /**
   * A grade says the answer left this point out ("untested"): not an attempt at it. An answer with no grade yet is not
   * left out.
   */
  readonly leftOut: boolean;
}
/** A passed "I already know this" run, closing here in the order of events. */
export interface RunPassed {
  readonly passed: true;
  readonly at: number;
}

/**
 * The verdicts for one key point's answers (null for a run marker), in the order of events, the gap each answer
 * survived (schedule.ts; null for a run marker or a point not yet exposed), and the track it ends on. `reads` is every
 * first read of a card that teaches the point, in any lesson of its idea, sorted by time.
 */
export function foldPoint(
  items: readonly (PointAnswer | RunPassed)[],
  reads: readonly number[],
  rules: Rules,
): { verdicts: (Verdict | null)[]; survived: (number | null)[]; track: Track } {
  let track = start(reads[0] ?? null, rules);
  let r = 0;
  const verdicts: (Verdict | null)[] = [];
  const survived: (number | null)[] = [];
  for (const a of items) {
    if ("passed" in a) {
      track = knownAt(track, a.at, rules);
      verdicts.push(null);
      survived.push(null);
      continue;
    }
    for (let read = reads[r]; read !== undefined && read <= a.at; read = reads[++r]) track = expose(track, read);
    survived.push(survivedAt(track, a.at));
    const v = judge({ ...a, speaksTo: !a.leftOut }, track, rules);
    verdicts.push(v);
    // A cancelled answer never happened; a frozen one is on hold and moves nothing, but the learner did see the point.
    if (a.frozen && !a.cancelled) track = expose(track, a.at);
    else if (!a.cancelled)
      track = advance(
        track,
        { at: a.at, counts: v.counts, timing: a.outcome?.timing ?? null, error: a.outcome?.error ?? false },
        rules,
      );
  }
  for (const read of reads.slice(r)) track = expose(track, read);
  return { verdicts, survived, track };
}

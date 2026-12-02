/**
 * Cold: is this answer cold evidence? The one place that decides it, for the device that is answering (its claim) and
 * for replay (the claim corrected), so every device agrees on every answer.
 *
 * Hides the rule. The first answer on a key point in a day is evidence, however early it comes; the gap table decides
 * only what the app suggests, never what counts, so practising more never costs progress. Any other answer is practice,
 * and a claim of practice for a reason the record can work out is not kept: it is worked out again.
 *
 * Callers may rely on: `judge`, `wouldCount` and `foldPoint` are pure. `foldPoint` takes one key point's answers in the
 * order of events and gives the same verdicts on every device that holds the same events. Replay (record/replay.ts)
 * says which reads are first reads of a card; schedule.ts holds what an exposure is and how the step moves.
 */
import type { AttemptCounts, AttemptInput } from "../types";
import { stillSeen } from "./bank";
import type { Outcome } from "./evidence";
import type { Rules } from "./rules";
import { advance, expose, knownAt, start, survivedAt, type Track } from "./schedule";

export type ColdWhy = NonNullable<AttemptInput["why"]>;

const DEVICE_ONLY: ReadonlySet<ColdWhy> = new Set(["notesOpen", "afterRefresher", "reAsk", "inLesson"]);

interface Verdict {
  readonly counts: AttemptCounts;
  /** Absent for a cancelled or frozen answer, which has no reason of its own. */
  readonly why?: ColdWhy;
}

interface ColdFacts {
  readonly at: number;
  readonly form: "tap" | "typed";
  readonly claimed: AttemptCounts;
  readonly claimedWhy?: ColdWhy;
  readonly cancelled: boolean;
  readonly frozen: boolean;
  readonly guessing: boolean;
  /** When this question was last answered before, on any device (a skipped question is not seen); null if never. */
  readonly seenAt: number | null;
  /** Whether the answer says anything about the point. */
  readonly speaksTo: boolean;
}

const PRACTICE = (why?: ColdWhy): Verdict => (why ? { counts: "practice", why } : { counts: "practice" });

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

export interface PointAnswer extends Omit<ColdFacts, "speaksTo"> {
  readonly outcome: Outcome | null;
  /** A grade says "untested": not an attempt at this point. An answer with no grade yet is not left out. */
  readonly leftOut: boolean;
}
export interface RunPassed {
  readonly passed: true;
  readonly at: number;
}

/**
 * Verdicts and survived gaps are null for a run marker; `reads` is every first read of a card that teaches the point,
 * by time.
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
    // A frozen answer moves nothing, but the learner did see the point.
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

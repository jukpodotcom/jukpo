/**
 * The reason given with a pick, and what the grader made of it: the learner's
 * line, then "Reading your reason…" while the grader is at it, "The grader will
 * read it later." when it is not going to now, and once it has read it the one
 * sentence it says, what was missing and what to look at. The pick itself is
 * already marked on its option; this is only about the why, so the words are
 * said once. It only presents what the core's `PointResult`s hold.
 */
import type { PointResult } from "../../core";
import { Eyebrow } from "../components/StepCard";
import { WorkMark } from "../components/WorkMark";
import { Line } from "../content/prose/Prose";
import { ANSWERED } from "../app/words";

export function ReasonFeedback({
  reason,
  points,
  summary,
  pending,
  reading,
}: {
  reason: string;
  points: readonly PointResult[];
  summary: string | null;
  pending: boolean;
  reading: boolean;
}) {
  const read = points.filter((p) => p.model && p.model.mark !== "untested");
  const said = read.flatMap((p) => [p.model!.missing ?? p.model!.error, p.model!.tip].flatMap((t) => (t ? [t] : [])));
  return (
    <div data-testid="reason-feedback" className="flex flex-col gap-1.5">
      <Eyebrow>{ANSWERED.yourReason}</Eyebrow>
      <p className="whitespace-pre-wrap text-body text-ink">{reason}</p>
      {pending && (
        <p className="flex flex-wrap items-center gap-x-1.5 text-small text-faint">
          {reading && <WorkMark />}
          <span data-testid="feedback-state" className="text-soft">
            {reading ? ANSWERED.readingReason : ANSWERED.laterReason}
          </span>
        </p>
      )}
      {!pending && summary && (
        <p data-testid="feedback-summary" className="text-body text-ink">
          <Line text={summary} />
        </p>
      )}
      {!pending &&
        [...new Set(said)].map((t) => (
          <p key={t} data-testid="reason-note" className="text-small text-soft">
            <Line text={t} />
          </p>
        ))}
    </div>
  );
}

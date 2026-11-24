/**
 * What a typed answer earned, as the grader read it: its one sentence on the
 * whole answer, and per key point the mark, the learner's own words that earned
 * it, what was missing and what to look at, with a quiet line where the
 * learner's own mark differs, and on a Partly or Not yet the short re-teach
 * (the point's lesson card or cards, passed in: no model is asked). Until the
 * grader's reading is in, the learner's own marks stand, said to be provisional:
 * "Reading your answer…" while it works, and "The grader will read it later."
 * when it is not going to now (no model, a failure). It is never a wait for the
 * learner.
 *
 * It only presents. Whether the two marks agree is the host's (from evidence:
 * `confirmed`); this draws what it is told, plus the whole answer's word from
 * the marks shown (the core's `overallWord`). The three buttons are the host's
 * to handle; one with no handler is not shown.
 *
 * It draws the parts of a step card, each thing said once: the head (How you
 * did, the whole answer's word, the grader's state and the practice note),
 * one row per key point (its mark, the learner's words or what was missing,
 * what to look at), the grader's sentence, the short re-teach once for every
 * point that needs it (its cards and what a full answer also says, each said
 * once however many points share them), and the foot.
 */
import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { MARK_WORDS, overallWord, succeeded, type KeyPointId, type Mark, type OverallWord } from "../../core";
import { ActivityHeader } from "../components/ActivityHeader";
import { Button } from "../components/Button";
import { Verdict, type Tone } from "../components/Marks";
import { Eyebrow, Foot, Part } from "../components/StepCard";
import { Line, Prose } from "../content/prose/Prose";
import { fenced } from "../content/prose/fence";
import { ANSWERED, WAITING } from "../app/words";
import { QuietActions } from "./TapAsk";

export interface PointFeedback {
  id: KeyPointId;
  text: string;
  /** The learner's own mark, if they marked it. */
  learner: Mark | null;
  /** The model's reading, or null while it has not come. A quote or error is the model's words. */
  model: { mark: Mark | "untested"; quote?: string; error?: string; missing?: string; tip?: string } | null;
  /** The quote is in the learner's text (the core's `quoteHolds`); a quote that is not is never shown as theirs. */
  quoteOk: boolean;
  /** The two marks agree, or code graded it (from evidence). */
  confirmed: boolean;
  /** The mark the point counts as now (from evidence: the lowest known). */
  mark: Mark | null;
  /** The must-haves the answer missed. */
  missed: string[];
  /** The point's lesson card text or texts, shown again for a Partly or Not yet. */
  reteach: string[];
}

const TONE: Record<Mark, Tone> = { gotIt: "right", mostly: "right", partly: "partly", notYet: "wrong" };
const WORD_TONE: Record<OverallWord, Tone> = { Right: "right", "Mostly correct": "right", "Somewhat correct": "partly", Incorrect: "wrong" };
const credited = (m: Mark | "untested" | null): boolean => m !== null && m !== "untested" && succeeded(m);

/** What a point is shown as now: the grader's mark once it has read it, else the learner's. */
function shownMark(p: PointFeedback): Mark | null {
  const model = p.model && p.model.mark !== "untested" ? p.model : null;
  return model ? (p.mark ?? (model.mark as Mark)) : (p.mark ?? p.learner);
}
const needsReteach = (p: PointFeedback) => { const m = shownMark(p); return m === "partly" || m === "notYet"; };

function Point({ p, onDispute }: { p: PointFeedback; onDispute?(point: KeyPointId): void }) {
  const model = p.model && p.model.mark !== "untested" ? p.model : null;
  const disagrees = p.learner !== null && model !== null && !p.confirmed;
  const differs = p.learner !== null && model !== null && p.learner !== model.mark;
  const shown = shownMark(p);
  const showsQuote = model !== null && p.quoteOk && !!model.quote && model.mark !== "notYet";
  const missing = model && !credited(model.mark) ? (model.missing ?? model.error) : model?.missing;
  return (
    <li data-testid="typed-point" className="grid grid-cols-[6.5rem_1fr] items-start gap-x-3 gap-y-1">
      <span className="pt-px">{showsQuote && credited(model.mark) ? <Verdict tone="right">You did this</Verdict> : shown && <Verdict tone={TONE[shown]}>{MARK_WORDS[shown]}</Verdict>}</span>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-body font-medium text-ink"><Line text={p.text} /></p>
        <div className="flex flex-col gap-1 text-small text-soft">
          {showsQuote && <q className="text-soft">{p.model!.quote}</q>}
          {model === null && p.learner !== null && <p className="text-faint">Your mark, for now.</p>}
          {credited(model?.mark ?? null) && !p.quoteOk && <p>The grader did not show your own words for this, so it counts as Partly.</p>}
          {missing && <p><Line text={missing} /></p>}
          {model?.tip && <p data-testid="point-tip" className="text-ink"><Line text={model.tip} /></p>}
          {model === null && p.missed.length > 0 && <p>Missed: {p.missed.join("; ")}</p>}
          {differs && (
            <p data-testid="differs" className="text-faint">
              You said {MARK_WORDS[p.learner!]}; the grader read {MARK_WORDS[model.mark as Mark]} {"\u2014"} the lower counts.{disagrees && " We\u2019ll look at this again soon."}{" "}
              {disagrees && onDispute && <Button variant="quiet" onClick={() => onDispute(p.id)}>I did say that</Button>}
            </p>
          )}
        </div>
      </div>
    </li>
  );
}

/** Each thing once, in the order first met. */
const once = (xs: readonly string[]) => [...new Set(xs)];

/** An answer in code: what the learner wrote and the reference, side by side, both highlighted. */
export interface CodeFeedback {
  language: string;
  yours: string;
  reference: string;
}

export function TypedFeedback({ points, summary, reading, code, onDispute, onNotTaught, onReport, note, after, next, leave }: { points: readonly PointFeedback[]; summary: string | null; reading: boolean; /** The answer was code: it is shown beside the reference. */ code?: CodeFeedback; onDispute?(point: KeyPointId): void; onNotTaught?(note: string): void; onReport?(note: string): void; /** The head's note (the practice note). */ note?: ReactNode; /** A part the host adds after the feedback ("That's what counts for today"). */ after?: ReactNode; /** The way on (the primary) and the way out, at the foot. */ next?: ReactNode; leave?: ReactNode }) {
  const word = overallWord(points.map((p) => p.mark ?? p.learner ?? "untested"));
  const read = points.some((p) => p.model !== null);
  const again = points.filter(needsReteach);
  const cards = once(again.flatMap((p) => p.reteach));
  const include = once(again.flatMap((p) => p.missed));
  return (
    <section data-testid="typed-feedback" aria-label="How you did" className="divide-y divide-line">
      <Part>
        <ActivityHeader
          kind="typedFeedback"
          status={word && <span data-testid="overall-word" className="inline-flex"><Verdict tone={WORD_TONE[word]}>{word}</Verdict></span>}
          note={(!read || note) && (
            <div className="flex flex-col gap-0.5">
              {!read && (
                <p className="flex flex-wrap items-center gap-x-1.5">
                  {reading && <Loader2 className="size-3 animate-spin" aria-hidden />}
                  <span data-testid="feedback-state" className="text-soft">{reading ? "Reading your answer\u2026" : "The grader will read it later."}</span>
                  <span>{reading ? WAITING.grading : WAITING.gradingLater}</span>
                </p>
              )}
              {note}
            </div>
          )}
        />
        <ul className="flex flex-col gap-3">
          {points.map((p) => (
            <Point key={p.id} p={p} {...(onDispute ? { onDispute } : {})} />
          ))}
        </ul>
      </Part>
      {summary && read && (
        <Part>
          <p data-testid="feedback-summary" className="text-body text-ink"><Line text={summary} /></p>
        </Part>
      )}
      {code && (
        <div data-testid="code-compare" className="grid grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
          <div className="flex min-w-0 flex-col gap-1.5 bg-recessed px-5 py-4">
            <Eyebrow>{ANSWERED.yourCode}</Eyebrow>
            <Prose text={fenced(code.yours, code.language)} />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5 px-5 py-4">
            <Eyebrow>{ANSWERED.referenceCode}</Eyebrow>
            <Prose text={fenced(code.reference, code.language)} />
          </div>
        </div>
      )}
      {cards.length + include.length > 0 && (
        <Part recessed testId="reteach">
          <Eyebrow>{ANSWERED.reteach}</Eyebrow>
          {cards.map((t) => <Prose key={t} text={t} />)}
          {include.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-small text-faint">{ANSWERED.include}</p>
              <ul className="list-disc pl-5 text-body text-ink">{include.map((m) => <li key={m}>{m}</li>)}</ul>
            </div>
          )}
        </Part>
      )}
      {after && <Part>{after}</Part>}
      <Foot quiet={<QuietActions {...(onNotTaught ? { onNotTaught } : {})} {...(onReport ? { onReport } : {})} />}>
        {next}
        {leave}
      </Foot>
    </section>
  );
}

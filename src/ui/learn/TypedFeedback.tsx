/**
 * What a typed answer earned, point by point: the learner's mark and the
 * model's, "You did this" with the quote the learner really wrote, what was
 * missed, and on a Partly or Not yet the short re-teach (the point's lesson
 * card or cards and its missed must-haves, passed in: no model is asked). The
 * model's marks arrive later, so a point can be waiting; it is never a wait
 * for the learner.
 *
 * It only presents. Whether the two marks agree is the host's (from evidence:
 * `confirmed`); this draws what it is told, plus the whole answer's word from
 * the marks shown (the core's `overallWord`). The four buttons are the host's
 * to handle; one with no handler is not shown.
 */
import { MARK_WORDS, overallWord, succeeded, type KeyPointId, type Mark, type OverallWord } from "../../core";
import { Button } from "../components/Button";
import { Chip } from "../components/Marks";

export interface PointFeedback {
  id: KeyPointId;
  text: string;
  /** The learner's own mark, if they marked it. */
  learner: Mark | null;
  /** The model's reading, or null while it has not come. A quote or error is the model's words. */
  model: { mark: Mark | "untested"; quote?: string; error?: string } | null;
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

const COLOUR: Record<Mark, string> = { gotIt: "var(--sage-ink)", mostly: "var(--sage-ink)", partly: "var(--amber)", notYet: "var(--danger)" };
const WORD_COLOUR: Record<OverallWord, string> = { Right: "var(--sage-ink)", "Mostly correct": "var(--sage-ink)", "Somewhat correct": "var(--amber)", Incorrect: "var(--danger)" };
const markChip = (m: Mark) => <Chip colour={COLOUR[m]}>{MARK_WORDS[m]}</Chip>;
const credited = (m: Mark | "untested" | null): boolean => m !== null && m !== "untested" && succeeded(m);

function Point({ p, onDispute }: { p: PointFeedback; onDispute?(point: KeyPointId): void }) {
  const model = p.model && p.model.mark !== "untested" ? p.model : null;
  const disagrees = p.learner !== null && model !== null && !p.confirmed;
  const shown = p.mark ?? p.learner;
  const showsQuote = credited(model?.mark ?? null) && p.quoteOk && !!p.model?.quote;
  const reteach = (shown === "partly" || shown === "notYet") && p.reteach.length > 0;
  return (
    <li data-testid="typed-point" className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {showsQuote ? <Chip colour="var(--sage-ink)">You did this</Chip> : shown && markChip(shown)}
        <span className="text-body text-ink">{p.text}</span>
      </div>
      <div className="flex flex-col gap-1 pl-0.5 text-small text-soft">
        {showsQuote && <q>{p.model!.quote}</q>}
        {p.model === null && <p className="text-faint">Still being read.</p>}
        {credited(model?.mark ?? null) && !p.quoteOk && <p>The model did not show your own words for this, so it counts as Partly.</p>}
        {model && !credited(model.mark) && model.error && <p>{model.error}</p>}
        {!reteach && p.missed.length > 0 && <p>Missed: {p.missed.join("; ")}</p>}
        {disagrees && (
          <p>
            You marked {MARK_WORDS[p.learner!]}; the model marked {MARK_WORDS[model.mark as Mark]}. We read this differently, so we'll look at this again soon.{" "}
            {onDispute && <Button variant="quiet" onClick={() => onDispute(p.id)}>I did say that</Button>}
          </p>
        )}
      </div>
      {reteach && (
        <div data-testid="reteach" className="mt-1 rounded-control bg-recessed p-3 text-body text-ink">
          <p className="mb-1 text-eyebrow font-semibold uppercase tracking-wide text-faint">Once more, short</p>
          {p.reteach.map((t) => (
            <p key={t}>{t}</p>
          ))}
          {p.missed.length > 0 && <ul className="mt-1 list-disc pl-5">{p.missed.map((m) => <li key={m}>{m}</li>)}</ul>}
        </div>
      )}
    </li>
  );
}

export function TypedFeedback({ points, onDispute, onNotTaught, onReport }: { points: readonly PointFeedback[]; onDispute?(point: KeyPointId): void; onNotTaught?(): void; onReport?(): void }) {
  const word = overallWord(points.map((p) => p.mark ?? p.learner ?? "untested"));
  return (
    <section data-testid="typed-feedback" role="status" className="flex flex-col gap-3">
      <p className="flex items-center gap-2 text-eyebrow font-semibold uppercase tracking-wide text-faint">
        How it went
        {word && <span data-testid="overall-word" className="normal-case tracking-normal"><Chip colour={WORD_COLOUR[word]}>{word}</Chip></span>}
      </p>
      <ul className="flex flex-col gap-3">
        {points.map((p) => (
          <Point key={p.id} p={p} {...(onDispute ? { onDispute } : {})} />
        ))}
      </ul>
      {(onNotTaught || onReport) && (
        <div className="flex gap-1.5">
          {onNotTaught && <Button variant="quiet" onClick={onNotTaught}>This wasn't taught</Button>}
          {onReport && <Button variant="quiet" onClick={onReport}>Report an error</Button>}
        </div>
      )}
    </section>
  );
}

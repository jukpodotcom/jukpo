/**
 * What a typed answer earned, in the order the learner needs it: the whole
 * answer's word and the grader's one sentence; the question; one row per key
 * point (its mark, the point, the learner's own words that earned it; for a
 * point not Got it, what was missing; "Left out" for one it did not get to);
 * the learner's full answer and a complete answer, folded until asked for; one
 * re-teach, folded, for every point that needs it; and the foot.
 *
 * Model-first: it is drawn the moment the answer is sent, each point "Reading…"
 * until the grader's mark lands, and going on (the host's Next, live all along)
 * is agreeing with it. Where something is held against the learner (a point not
 * credited) the row offers "I did say that". Where the learner marked the answer
 * themselves (no model could read it then, or an older answer), their marks show
 * until the grader's, said to be provisional, and a mark of theirs the grader
 * read lower says so ("the lower counts"): that line exists only there.
 *
 * It only presents. Whether marks agree, what the grader's reading counts as and whether "I did say that" is offered
 * are the core's (from evidence: `confirmed`, `grader`, `disputable`); this draws what it is told, plus the whole
 * answer's word from the marks shown (the core's `overallWord`), in the tone of its verdict (the core's `VERDICT`). A
 * button with no handler is not shown.
 */
import type { ReactNode } from "react";
import { MARK_WORDS, overallWord, VERDICT, type KeyPointId, type Mark } from "../../core";
import { ActivityHeader } from "../components/ActivityHeader";
import { Button } from "../components/Button";
import { Verdict, type Tone } from "../components/Marks";
import { Eyebrow, Foot, Part } from "../components/StepCard";
import { WorkMark } from "../components/WorkMark";
import { Line, Prose } from "../content/prose/Prose";
import { fenced } from "../content/prose/fence";
import { ANSWERED, WAITING } from "../app/words";
import { QuietActions } from "./TapAsk";
import { cx } from "../components/cx";

export interface PointFeedback {
  id: KeyPointId;
  text: string;
  /** The learner's own mark, if they marked it. */
  learner: Mark | null;
  /** The model's reading, or null while it has not come. A quote or error is the model's words. */
  model: { mark: Mark | "untested"; quote?: string; error?: string; missing?: string; tip?: string } | null;
  /** The quote is in the learner's text (the core's `quoteHolds`); a quote that is not is never shown as theirs. */
  quoteOk: boolean;
  /**
   * What the grader's reading counts as, its quote checked (the core's `grader`); null until it has marked the point.
   */
  grader: Mark | null;
  /** The two marks agree, the model's stands alone, or code graded it (from evidence). */
  confirmed: boolean;
  /** "I did say that" is offered (the core's `disputable`). */
  disputable: boolean;
  /**
   * The learner said "I did say that" of this point and the record has not settled it since (from the session: the
   * core's `disputed`). Absent: not disputed.
   */
  disputed?: boolean;
  /** The mark the point counts as now (from evidence). */
  mark: Mark | null;
  /** The lesson's must-haves the answer was not credited with. */
  missed: string[];
  /** The point's lesson card text or texts, shown again for a point that needs it. */
  reteach: string[];
}

const TONE: Record<Mark, Tone> = { gotIt: "right", mostly: "right", partly: "partly", notYet: "wrong" };

/**
 * What a point is shown as now: the grader's mark once it has read it (Left out when it says the answer did not get to
 * it), else the learner's; null while neither is in.
 */
function shownMark(p: PointFeedback): Mark | "untested" | null {
  if (p.model?.mark === "untested") return p.learner ?? "untested";
  if (p.model) return p.mark ?? p.model.mark;
  return p.mark ?? p.learner;
}
const needsReteach = (p: PointFeedback) => {
  const m = shownMark(p);
  return m === "partly" || m === "notYet" || m === "untested";
};

function Point({
  p,
  waiting,
  onDispute,
}: {
  p: PointFeedback;
  /** The grader is still to read it. */ waiting: boolean;
  onDispute?(point: KeyPointId): void;
}) {
  const disputed = p.disputed === true;
  const model = p.model && p.model.mark !== "untested" ? p.model : null;
  const shown = shownMark(p);
  const quote = model !== null && p.quoteOk && model.mark !== "notYet" ? model.quote : null;
  // The grader credited words that are not the learner's: its reading counts for less than its mark said (the quote
  // check).
  const unquoted = model !== null && p.grader !== null && p.grader !== model.mark ? p.grader : null;
  const differs =
    p.learner !== null && p.grader !== null && p.learner !== p.grader ? { learner: p.learner, grader: p.grader } : null;
  const disagrees = differs && !p.confirmed;
  if (shown === null)
    return (
      <li
        data-testid="typed-point"
        data-state="reading"
        className="grid grid-cols-[6.5rem_1fr] items-start gap-x-3 gap-y-1"
      >
        <span className="inline-flex items-center gap-1.5 pt-px text-small text-faint">
          {waiting && <WorkMark />}
          {waiting ? ANSWERED.readingPoint : ""}
        </span>
        <p className="text-body font-medium text-faint">
          <Line text={p.text} />
        </p>
      </li>
    );
  return (
    <li data-testid="typed-point" className="grid grid-cols-[6.5rem_1fr_auto] items-start gap-x-3 gap-y-1">
      <span className="pt-px">
        {shown === "untested" ? (
          <Verdict tone="partly">{ANSWERED.leftOut}</Verdict>
        ) : (
          <Verdict tone={TONE[shown]}>{MARK_WORDS[shown]}</Verdict>
        )}
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-body font-medium text-ink">
          <Line text={p.text} />
        </p>
        <div className="flex flex-col gap-1 text-small text-soft">
          {quote && <q className="text-soft">{quote}</q>}
          {shown === "untested" && <p>{ANSWERED.leftOutLine}</p>}
          {model === null && p.learner !== null && <p className="text-faint">Your mark, for now.</p>}
          {unquoted !== null && (
            <p>The grader did not show your own words for this, so it counts as {MARK_WORDS[unquoted]}.</p>
          )}
          {shown !== "untested" && shown !== "gotIt" && p.missed.length > 0 && (
            <p data-testid="point-missing">{ANSWERED.missing(p.missed)}</p>
          )}
          {differs && (
            <p data-testid="differs" className="text-faint">
              You said {MARK_WORDS[differs.learner]}; the grader read {MARK_WORDS[differs.grader]} {"\u2014"} the lower
              counts.
              {disagrees && " We\u2019ll look at this again soon."}
            </p>
          )}
          {disputed && (
            <p data-testid="disputed" className="text-faint">
              Noted. It won&rsquo;t move your level until it is looked at again.
            </p>
          )}
        </div>
      </div>
      {/* "I did say that" where something is held against the learner: by the grader alone, or where the two
          disagree. */}
      <span>
        {onDispute && p.disputable && (
          <Button variant="quiet" onClick={() => onDispute(p.id)}>
            {ANSWERED.disputeSay}
          </Button>
        )}
      </span>
    </li>
  );
}

/** Each thing once, in the order first met. */
const once = (xs: readonly string[]) => [...new Set(xs)];

/**
 * The question, the learner's words and a complete answer, kept together; both answers are highlighted as code when the
 * answer is code.
 */
export interface CompareAnswers {
  prompt: string;
  yours: string;
  reference: string;
  language?: string;
}

export function TypedFeedback({
  points,
  summary,
  reading,
  compare,
  onDispute,
  onNotTaught,
  onReport,
  note,
  after,
  next,
  leave,
  quiet,
}: {
  points: readonly PointFeedback[];
  summary: string | null;
  reading: boolean;
  /** The learner's words beside a good answer. */ compare?: CompareAnswers;
  onDispute?(point: KeyPointId): void;
  onNotTaught?(note: string): void;
  onReport?(note: string): void;
  /** The head's note (the practice note). */ note?: ReactNode;
  /** A part the host adds after the feedback ("That's what counts for today"). */ after?: ReactNode;
  /** The way on (the primary) and the way out, at the foot. */ next?: ReactNode;
  leave?: ReactNode;
  /** More quiet things at the foot's right (a line that more questions are being written). */ quiet?: ReactNode;
}) {
  const marks = points.map((p) => shownMark(p));
  const known = marks.every((m) => m !== null);
  const word = known ? overallWord(points.map((p) => p.mark ?? p.learner ?? "untested")) : null;
  // The grader has read it once any point has its mark; until then it is still to read (`reading`: reading it now).
  const read = points.some((p) => p.model !== null);
  const again = points.filter(needsReteach);
  const cards = once(again.flatMap((p) => p.reteach));
  const include = once(again.flatMap((p) => p.missed));
  const codeLanguage = compare?.language;
  const code = codeLanguage !== undefined;
  return (
    <section data-testid="typed-feedback" aria-label="How you did" className="divide-y divide-line">
      <Part>
        <ActivityHeader
          kind="typedFeedback"
          status={
            word && (
              <span data-testid="overall-word" className="inline-flex">
                <Verdict tone={VERDICT[word]}>{word}</Verdict>
              </span>
            )
          }
          note={
            (!read || note) && (
              <div className="flex flex-col gap-0.5">
                {!read && (
                  <p className="flex flex-wrap items-center gap-x-1.5">
                    {reading && <WorkMark />}
                    <span data-testid="feedback-state" className="text-soft">
                      {reading ? "Reading your answer\u2026" : "The grader will read it later."}
                    </span>
                    <span>{reading ? WAITING.grading : WAITING.gradingLater}</span>
                  </p>
                )}
                {note}
              </div>
            )
          }
        />
        {/* Mounted before the summary lands, so the grader's line is announced with the rows, not silently. */}
        <div aria-live="polite" className="empty:hidden">
          {summary && read && (
            <p data-testid="feedback-summary" className="text-body text-soft">
              <Line text={summary} />
            </p>
          )}
        </div>
      </Part>
      {compare && (
        <Part testId="answered-question">
          <Eyebrow>{ANSWERED.answeredQuestion}</Eyebrow>
          <div className="font-medium text-ink">
            <Prose text={compare.prompt} />
          </div>
        </Part>
      )}
      <Part>
        <ul aria-live="polite" className="flex flex-col gap-3 divide-line">
          {points.map((p) => (
            <Point key={p.id} p={p} waiting={reading} {...(onDispute ? { onDispute } : {})} />
          ))}
        </ul>
      </Part>
      {compare && (
        <details data-testid={code ? "code-compare" : "answer-compare"}>
          <summary className="cursor-pointer select-none px-5 py-3 text-small text-soft">
            {ANSWERED.compareAnswers}
          </summary>
          <div
            className={cx(
              "grid grid-cols-1 divide-y divide-line border-t border-line md:grid-cols-2 md:divide-x",
              "md:divide-y-0",
            )}
          >
            <div className="flex min-w-0 flex-col gap-1.5 bg-recessed px-5 py-4">
              <Eyebrow>{code ? ANSWERED.yourCode : ANSWERED.yourAnswer}</Eyebrow>
              {codeLanguage !== undefined ? (
                <Prose text={fenced(compare.yours, codeLanguage)} />
              ) : (
                <p data-testid="your-answer" className="whitespace-pre-wrap text-body">
                  {compare.yours}
                </p>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-1.5 px-5 py-4">
              <Eyebrow>{code ? ANSWERED.referenceCode : ANSWERED.completeAnswer}</Eyebrow>
              {codeLanguage !== undefined ? (
                <Prose text={fenced(compare.reference, codeLanguage)} />
              ) : (
                <div data-testid="good-answer" className="text-body">
                  <Prose text={compare.reference} />
                </div>
              )}
            </div>
          </div>
        </details>
      )}
      {cards.length + include.length > 0 && (
        <Part recessed testId="reteach">
          <details className="text-small">
            <summary className="cursor-pointer select-none text-soft">{ANSWERED.reteach}</summary>
            <div className="mt-3 flex flex-col gap-3 text-body">
              {cards.map((t) => (
                <Prose key={t} text={t} />
              ))}
              {include.length > 0 && (
                <div className="flex flex-col gap-1">
                  <p className="text-small text-faint">{ANSWERED.include}</p>
                  <ul className="list-disc pl-5 text-body text-ink">
                    {include.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </details>
        </Part>
      )}
      {after && <Part>{after}</Part>}
      <Foot
        quiet={
          <>
            {quiet}
            <QuietActions {...(onNotTaught ? { onNotTaught } : {})} {...(onReport ? { onReport } : {})} />
          </>
        }
      >
        {next}
        {leave}
      </Foot>
    </section>
  );
}

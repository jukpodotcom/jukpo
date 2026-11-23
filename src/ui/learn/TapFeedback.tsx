/**
 * What a tap answer earned: Right or Not quite, the misconception text if the
 * question carries one, the right answer, and the two ways to say the question
 * was wrong ("This wasn't taught", "Report an error"). It only presents: the
 * host decides what those two buttons do and passes the handlers (a button
 * whose handler is missing is not shown).
 */
import type { TapQuestion, TapResult } from "../../core";
import { Button } from "../components/Button";
import { cx } from "../components/cx";

export function TapFeedback({ question, result, onNotTaught, onReport }: { question: TapQuestion; result: TapResult; onNotTaught?(): void; onReport?(): void }) {
  const numbered = question.shape === "order";
  return (
    <div role="status" className="flex flex-col gap-2.5 text-body">
      <p className={cx("font-medium", result.right ? "text-sage-ink" : "text-ink")}>{result.right ? "Right" : "Not quite"}</p>
      {result.feedback.map((f, i) => (
        <p key={i} className="text-soft">{f}</p>
      ))}
      {!result.right && (
        <div>
          <p className="mb-1 text-eyebrow font-medium uppercase tracking-wide text-faint">The right answer</p>
          {numbered ? (
            <ol className="list-decimal pl-5 text-ink">{result.answer.map((a, i) => <li key={i}>{a}</li>)}</ol>
          ) : (
            <ul className="text-ink">{result.answer.map((a, i) => <li key={i}>{a}</li>)}</ul>
          )}
        </div>
      )}
      {(onNotTaught || onReport) && (
        <div className="flex gap-1.5">
          {onNotTaught && <Button variant="quiet" onClick={onNotTaught}>This wasn't taught</Button>}
          {onReport && <Button variant="quiet" onClick={onReport}>Report an error</Button>}
        </div>
      )}
    </div>
  );
}

/**
 * A typed question: the prompt, a box for two or three sentences, and the one
 * optional chip ("Mostly guessing"). It only presents: the text so far comes in
 * and goes out through `onChange` (the host keeps the unsent draft, see the
 * core's `writeDraft`), and `onSubmit` gives the text and the chip.
 *
 * There is no built-in dictation; the box says the system's works in it.
 */
import { useState } from "react";
import { Button } from "../components/Button";
import { TextArea } from "../components/Controls";

export function TypedQuestion({ prompt, hint, value, onChange, onSubmit, disabled, maxLength }: { prompt: string; /** The most characters the box takes (the rules' `answerMaxChars`); a count shows as it nears. */ maxLength: number; /** A line over the box ("Say which keys, and where they go"). */ hint?: string; value: string; onChange(text: string): void; onSubmit(answer: { text: string; guessing: boolean }): void; disabled?: boolean }) {
  const [guessing, setGuessing] = useState(false);
  const ready = value.trim() !== "" && !disabled;
  return (
    <form
      data-testid="typed-question"
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSubmit({ text: value.trim(), guessing });
      }}
    >
      <div>
        <p className="mb-1 text-eyebrow font-semibold uppercase tracking-wide text-faint">Question</p>
        <p className="text-body text-ink">{prompt}</p>
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="text-small text-faint">{hint ?? "Answer in two or three sentences, in your own words."}</span>
        <TextArea
          aria-label="Your answer"
          rows={4}
          maxLength={maxLength}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && ready) onSubmit({ text: value.trim(), guessing });
          }}
        />
        <span data-testid="answer-count" className="self-end text-small text-faint">{value.length.toLocaleString("en-US")} / {maxLength.toLocaleString("en-US")}</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-small text-soft">
          <input type="checkbox" className="accent-sage" checked={guessing} disabled={disabled} onChange={(e) => setGuessing(e.target.checked)} />
          Mostly guessing
        </label>
        <div className="ml-auto">
          <Button type="submit" variant="primary" disabled={!ready}>Submit answer</Button>
        </div>
      </div>
      <p className="text-small text-faint">Optional. "Mostly guessing": a right answer is not counted. To dictate, use your system's dictation in this box.</p>
    </form>
  );
}

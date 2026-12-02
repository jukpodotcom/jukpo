/**
 * A typed question as the parts of a step card: the head, the prompt, a box
 * for two or three sentences with its count, the one optional tick ("Mostly
 * guessing") with what it means, and the foot with Submit and the host's way
 * out. It only presents: the text so far comes in and goes out through
 * `onChange` (the host keeps the unsent draft, see the core's `writeDraft`),
 * and `onSubmit` gives the text and the tick.
 *
 * There is no built-in dictation; the help line says the system's works in it.
 */
import { lazy, Suspense, useId, useState, type ReactNode } from "react";
import { ActivityHeader } from "../components/ActivityHeader";
import { Button } from "../components/Button";
import { TextArea } from "../components/Controls";
import { Foot } from "../components/StepCard";
import type { StepHead } from "./TapAsk";
import { TapGuessing } from "./TapGuessing";
import { CODE_HELP, TYPED_HELP } from "../app/words";
import { Prose } from "../content/prose/Prose";

const CodeEditor = lazy(() => import("../content/code/CodeEditor"));

export function TypedQuestion({
  prompt,
  hint,
  language,
  value,
  onChange,
  onSubmit,
  disabled,
  maxLength,
  head,
  leave,
  quiet,
}: {
  prompt: string;
  /** The most characters the box takes (the rules' `answerMaxChars`); a count shows as it nears. */ maxLength: number;
  /** A line over the box ("Say which keys, and where they go"). */ hint?: string;
  /**
   * Set when the answer is code in this language: a code editor instead of the box for sentences.
   */
  language?: string;
  value: string;
  onChange(text: string): void;
  onSubmit(answer: { text: string; guessing: boolean }): void;
  disabled?: boolean;
  /** The head over the prompt; none when the host draws its own. */ head?: StepHead | null;
  /** The way out, at the foot. */ leave?: ReactNode;
  /** Quiet words at the foot's right. */ quiet?: ReactNode;
}) {
  const [guessing, setGuessing] = useState(false);
  const form = useId();
  const help = `${useId()}-help`;
  // Code keeps its indentation: only blank lines before it and space after it go.
  const answer = language !== undefined ? value.replace(/^(?:[ \t]*\n)+/, "").trimEnd() : value.trim();
  const ready = value.trim() !== "" && !disabled;
  return (
    <div data-testid="typed-question" className="divide-y divide-line">
      <form
        id={form}
        className="flex flex-col gap-3 px-5 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onSubmit({ text: answer, guessing });
        }}
      >
        {head && <ActivityHeader kind={head.kind} detail={head.detail} note={head.note} />}
        {head?.context}
        <div className="font-medium text-ink">
          <Prose text={prompt} />
        </div>
        {language !== undefined ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-small text-faint">{hint ?? "Write your code."}</span>
            <Suspense fallback={<p className="text-small text-faint">Opening the editor{"\u2026"}</p>}>
              <CodeEditor
                value={value}
                language={language}
                label="Your code"
                onChange={onChange}
                onSubmit={() => ready && onSubmit({ text: answer, guessing })}
                maxLength={maxLength}
                describedBy={help}
                {...(disabled ? { disabled } : {})}
              />
            </Suspense>
          </div>
        ) : (
          <label className="flex flex-col gap-1.5">
            <span className="text-small text-faint">
              {hint ?? "Answer in two or three sentences, in your own words."}
            </span>
            <TextArea
              aria-label="Your answer"
              rows={4}
              maxLength={maxLength}
              value={value}
              disabled={disabled}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && ready) onSubmit({ text: answer, guessing });
              }}
            />
          </label>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <TapGuessing checked={guessing} disabled={disabled} onChange={setGuessing} />
          <span
            data-testid="answer-count"
            className={`ml-auto text-small tabular-nums ${value.length >= maxLength ? "text-danger" : "text-faint"}`}
          >
            {value.length.toLocaleString("en-US")} / {maxLength.toLocaleString("en-US")}
          </span>
          <span role="status" className="sr-only">
            {value.length >= maxLength ? "That is the most the box takes." : ""}
          </span>
        </div>
        <p id={help} className="text-small text-faint">
          {language !== undefined ? CODE_HELP : TYPED_HELP}
        </p>
      </form>
      <Foot quiet={quiet}>
        <Button type="submit" form={form} variant="primary" disabled={!ready}>
          Submit answer
        </Button>
        {leave}
      </Foot>
    </div>
  );
}

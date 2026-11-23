/**
 * A choice: one option of several, as chips (a radio group underneath, so the
 * arrow keys move and Space chooses). It only presents: the question and its
 * layout come in, the chosen option id goes out through `onChange`.
 */
import type { DraftAnswer, TapLayout, TapQuestion } from "../../core";
import { cx } from "../components/cx";

export interface TapProps {
  question: TapQuestion;
  layout: TapLayout;
  /** The answer so far (see `startingAnswer`; `answerOf` says whether it is an answer yet). The component holds nothing of its own. */
  value: DraftAnswer;
  onChange(value: DraftAnswer): void;
  /** Once answered: the options can no longer be changed. */
  disabled?: boolean;
}

export function TapChoose({ question, layout, value, onChange, disabled }: TapProps) {
  if (layout.shape === "match") return null;
  return (
    <div role="radiogroup" aria-label={question.prompt} className="flex flex-col items-start gap-2">
      {layout.options.map((o) => (
        <label
          key={o.id}
          className={cx(
            "inline-flex h-7 cursor-pointer items-center rounded-control border border-edge px-3 text-small text-soft transition-colors hover:bg-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--focus)]",
            value.includes(o.id) && "border-ring bg-selected font-medium text-ink",
            disabled && "cursor-default hover:bg-transparent",
          )}
        >
          <input type="radio" name={question.id} className="sr-only" checked={value.includes(o.id)} disabled={disabled} onChange={() => onChange([o.id])} />
          {o.text}
        </label>
      ))}
    </div>
  );
}

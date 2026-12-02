/**
 * A choice: one option of several, as rows with a radio (a radio group
 * underneath, so the arrow keys move and Space chooses). Once answered, each
 * row says how it came out: the learner's pick right or wrong, the right answer
 * where it was not picked, the misconception under a wrong pick. It only
 * presents: the question and its layout come in, the chosen option id goes out
 * through `onChange`, and the verdicts come from the core (`result.marks`).
 *
 * Where a pick is the answer (`onPick`: a single choice with no reason asked),
 * a click, Enter or Space on an option answers with it; the arrow keys only move
 * the choice, so a keyboard learner is never answered for by passing over an option.
 */
import type { DraftAnswer, OptionId, TapLayout, TapQuestion, TapResult } from "../../core";
import { ANSWERED } from "../app/words";
import { OptionContent, optionClass, Radio, type OptionState } from "./Option";
import { Line } from "../content/prose/Prose";

export interface TapProps {
  question: TapQuestion;
  layout: TapLayout;
  /**
   * The answer so far (see `startingAnswer`; `answerOf` says whether it is an answer yet). The component holds nothing
   * of its own.
   */
  value: DraftAnswer;
  onChange(value: DraftAnswer): void;
  /** Once answered: the options can no longer be changed, and each is marked. */
  result?: TapResult | null;
  /** The pick is the answer: given the option picked. */
  onPick?(value: DraftAnswer): void;
}

/** A choice's or a spot's row state: picked or not while asking; the core's verdict once answered. */
export function pickState(id: OptionId, value: DraftAnswer, result: TapResult | null | undefined): OptionState {
  if (!result) return value.includes(id) ? "picked" : "idle";
  return result.marks.get(id)?.verdict ?? "none";
}

const TAG: Partial<Record<OptionState, string>> = {
  right: ANSWERED.yours,
  wrong: ANSWERED.yours,
  missed: ANSWERED.theRight,
};

export function TapChoose({ question, layout, value, onChange, result, onPick }: TapProps) {
  if (!("options" in layout)) return null;
  const done = !!result;
  return (
    <div role="radiogroup" aria-label={question.prompt} className="flex flex-col gap-2">
      {layout.options.map((o) => {
        const state = pickState(o.id, value, result);
        return (
          // A click from the pointer has a count (`detail`); one the arrow keys make has none.
          <label
            key={o.id}
            className={optionClass(state)}
            onClick={(e) => {
              if (onPick && !done && e.detail > 0) onPick([o.id]);
            }}
          >
            <input
              type="radio"
              name={question.id}
              className="sr-only"
              checked={value.includes(o.id)}
              disabled={done}
              onChange={() => onChange([o.id])}
              onKeyDown={(e) => {
                if (onPick && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  onPick([o.id]);
                }
              }}
            />
            <OptionContent
              state={state}
              indicator={<Radio on={state === "picked"} />}
              feedback={result?.marks.get(o.id)?.feedback}
              tag={TAG[state]}
            >
              <Line text={o.text} />
            </OptionContent>
          </label>
        );
      })}
    </div>
  );
}

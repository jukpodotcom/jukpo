/**
 * A choice: one option of several, as rows with a radio (a radio group
 * underneath, so the arrow keys move and Space chooses). Once answered, each
 * row says how it came out: the learner's pick right or wrong, the right answer
 * where it was not picked, the misconception under a wrong pick. It only
 * presents: the question and its layout come in, the chosen option id goes out
 * through `onChange`, and the verdicts come from the core (`result.marks`).
 */
import type { DraftAnswer, OptionId, TapLayout, TapQuestion, TapResult } from "../../core";
import { ANSWERED } from "../app/words";
import { OptionContent, optionClass, Radio, type OptionState } from "./Option";
import { Line } from "../content/prose/Prose";

export interface TapProps {
  question: TapQuestion;
  layout: TapLayout;
  /** The answer so far (see `startingAnswer`; `answerOf` says whether it is an answer yet). The component holds nothing of its own. */
  value: DraftAnswer;
  onChange(value: DraftAnswer): void;
  /** Once answered: the options can no longer be changed, and each is marked. */
  result?: TapResult | null;
}

/** A choice's or a spot's row state: picked or not while asking; the core's verdict once answered. */
export function pickState(id: OptionId, value: DraftAnswer, result: TapResult | null | undefined): OptionState {
  if (!result) return value.includes(id) ? "picked" : "idle";
  return result.marks.get(id)?.verdict ?? "none";
}

const TAG: Partial<Record<OptionState, string>> = { right: ANSWERED.yours, wrong: ANSWERED.yours, missed: ANSWERED.theRight };

export function TapChoose({ question, layout, value, onChange, result }: TapProps) {
  if (!("options" in layout)) return null;
  const done = !!result;
  return (
    <div role="radiogroup" aria-label={question.prompt} className="flex flex-col gap-2">
      {layout.options.map((o) => {
        const state = pickState(o.id, value, result);
        return (
          <label key={o.id} className={optionClass(state)}>
            <input type="radio" name={question.id} className="sr-only" checked={value.includes(o.id)} disabled={done} onChange={() => onChange([o.id])} />
            <OptionContent state={state} indicator={<Radio on={state === "picked"} />} feedback={result?.marks.get(o.id)?.feedback} tag={TAG[state]}>
              <Line text={o.text} />
            </OptionContent>
          </label>
        );
      })}
    </div>
  );
}

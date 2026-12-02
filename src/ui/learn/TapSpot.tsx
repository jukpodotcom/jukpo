/**
 * Spot the wrong step: the steps as a numbered list, each one tickable (a
 * checkbox underneath); the learner ticks the step or steps that are wrong.
 * Once answered, each step says how it came out: a wrong step spotted, a fine
 * step ticked, a wrong step missed, with the misconception under each wrong
 * step. It only presents: the ticked option ids go out through `onChange`.
 */
import type { OptionId } from "../../core";
import { ANSWERED } from "../app/words";
import { OptionContent, optionClass, TickBox, type OptionState } from "./Option";
import { pickState, type TapProps } from "./TapChoose";
import { Line } from "../content/prose/Prose";

const TAG: Partial<Record<OptionState, string>> = {
  right: ANSWERED.spotted,
  wrong: ANSWERED.fine,
  missed: ANSWERED.missedStep,
};

export function TapSpot({ question, layout, value, onChange, result }: TapProps) {
  if (!("options" in layout)) return null;
  const toggle = (id: OptionId) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  return (
    <ol role="group" aria-label={question.prompt} className="flex flex-col gap-2">
      {layout.options.map((o, i) => {
        const state = pickState(o.id, value, result);
        return (
          <li key={o.id}>
            <label className={optionClass(state)}>
              <input
                type="checkbox"
                className="sr-only"
                checked={value.includes(o.id)}
                disabled={!!result}
                onChange={() => toggle(o.id)}
              />
              <OptionContent
                state={state}
                indicator={<TickBox on={state === "picked"} />}
                feedback={result?.marks.get(o.id)?.feedback}
                tag={TAG[state]}
              >
                <span aria-hidden className="mr-2 text-faint tabular-nums">
                  {i + 1}.
                </span>
                <Line text={o.text} />
              </OptionContent>
            </label>
          </li>
        );
      })}
    </ol>
  );
}

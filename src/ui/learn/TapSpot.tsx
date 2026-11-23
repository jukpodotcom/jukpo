/**
 * Spot the wrong step: the steps as a numbered list, each one tickable (a
 * checkbox underneath); the learner ticks the step or steps that are wrong.
 * It only presents: the ticked option ids go out through `onChange`.
 */
import type { OptionId } from "../../core";
import { cx } from "../components/cx";
import type { TapProps } from "./TapChoose";

export function TapSpot({ question, layout, value, onChange, disabled }: TapProps) {
  if (layout.shape === "match") return null;
  const toggle = (id: OptionId) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  return (
    <ol role="group" aria-label={question.prompt} className="flex flex-col gap-2">
      {layout.options.map((o, i) => (
        <li key={o.id}>
          <label
            className={cx(
              "flex cursor-pointer items-start gap-2.5 rounded-control border border-edge px-3 py-2 text-body text-soft transition-colors hover:bg-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--focus)]",
              value.includes(o.id) && "border-ring bg-selected text-ink",
              disabled && "cursor-default hover:bg-transparent",
            )}
          >
            <input type="checkbox" className="sr-only" checked={value.includes(o.id)} disabled={disabled} onChange={() => toggle(o.id)} />
            <span aria-hidden className="w-4 shrink-0 text-faint tabular-nums">{i + 1}.</span>
            <span className="min-w-0 flex-1">{o.text}</span>
          </label>
        </li>
      ))}
    </ol>
  );
}

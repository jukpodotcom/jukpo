/**
 * Match the pairs: two columns. Choose a left item, then a right one, and they
 * are paired (both show the same number); choose a paired item again to undo
 * its pair. Every control is a button, so Tab and Enter do all of it, and a
 * paired item's name says its partner ("Mod N, paired with ...").
 *
 * The pairs are `value` itself: a slot per left item holding its right
 * partner's id or null (`startingAnswer`). Only the left item being held is
 * the component's own state. `answerOf(value)` says when every pair is made.
 */
import { useState } from "react";
import { blankMark, type OptionId, type TapQuestion, type TapResult } from "../../core";
import { cx } from "../components/cx";
import { ANSWERED } from "../app/words";
import { OptionContent, optionClass } from "./Option";
import type { TapProps } from "./TapChoose";
import { Line } from "../content/prose/Prose";

/** A blank of a labelled diagram is shown as the number the diagram draws; every other left item as written. */
const leftText = (question: TapQuestion, text: string) => (question.shape === "label" ? blankMark(Number(text)) : text);

export function TapMatch(props: TapProps) {
  return props.result ? <Answered question={props.question} result={props.result} /> : <Asking {...props} />;
}

/** The pairs as given, each marked; a wrong one names the partner it goes with. */
function Answered({ question, result }: { question: TapQuestion; result: TapResult }) {
  const text = (id: OptionId | null | undefined) => question.options.find((o) => o.id === id)?.text ?? "";
  const lefts = question.options.filter((o) => o.side === "left");
  return (
    <ul aria-label={question.prompt} className="flex flex-col gap-2">
      {lefts.map((l, i) => {
        const m = result.marks.get(l.id);
        const state = m?.verdict === "right" ? "right" : "wrong";
        return (
          <li key={l.id} className={optionClass(state)}>
            <OptionContent
              state={state}
              indicator={null}
              tag={ANSWERED.yourPair}
              feedback={state === "wrong" && m?.partner ? ANSWERED.goesWith(text(m.partner)) : null}
            >
              <Line text={leftText(question, l.text)} />{" "}
              <span aria-hidden className="text-faint">
                {"\u2192"}
              </span>
              <span className="sr-only">, paired with</span>{" "}
              {text(result.given[i]) ? <Line text={text(result.given[i])} /> : "\u2014"}
            </OptionContent>
          </li>
        );
      })}
    </ul>
  );
}

function Asking({ question, layout, value, onChange }: TapProps) {
  const [held, setHeld] = useState<OptionId | null>(null);
  if (!("left" in layout)) return null;
  const { left, right } = layout;
  const partnerOf = (leftId: OptionId) => value[left.findIndex((l) => l.id === leftId)] ?? null;
  const leftOf = (rightId: OptionId) => left.find((l) => partnerOf(l.id) === rightId)?.id ?? null;
  const text = (id: OptionId | null) => [...left, ...right].find((o) => o.id === id)?.text ?? "";
  const set = (pairs: ReadonlyMap<OptionId, OptionId>) => onChange(left.map((l) => pairs.get(l.id) ?? null));
  const pairs = () =>
    new Map(
      left.flatMap((l) => {
        const r = partnerOf(l.id);
        return r ? [[l.id, r] as const] : [];
      }),
    );

  const pickLeft = (id: OptionId) => {
    if (partnerOf(id)) {
      const next = pairs();
      next.delete(id);
      set(next);
      setHeld(null);
    } else setHeld(held === id ? null : id);
  };
  const pickRight = (id: OptionId) => {
    const owner = leftOf(id);
    const next = pairs();
    if (!held) {
      if (owner) {
        next.delete(owner);
        set(next);
      }
      return;
    }
    if (owner) next.delete(owner);
    next.set(held, id);
    set(next);
    setHeld(null);
  };

  const item = (
    id: OptionId,
    label: string,
    n: number | null,
    partner: string,
    active: boolean,
    onClick: () => void,
  ) => (
    <li key={id}>
      <button
        type="button"
        aria-pressed={active || n !== null}
        aria-label={n !== null ? `${label}, paired with ${partner}` : undefined}
        onClick={onClick}
        className={cx(optionClass(active || n !== null ? "picked" : "idle"), "items-center")}
      >
        <span
          aria-hidden
          className={cx(
            "inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border text-eyebrow tabular-nums",
            n !== null ? "border-ring text-ink" : "border-transparent",
          )}
        >
          {n}
        </span>
        <span className="min-w-0 flex-1">
          <Line text={label} />
        </span>
      </button>
    </li>
  );

  return (
    <div role="group" aria-label={question.prompt} className="grid grid-cols-2 gap-x-6 gap-y-2">
      <ul aria-label={question.shape === "label" ? "Blanks" : "Left"} className="flex flex-col gap-2">
        {left.map((l, i) =>
          item(
            l.id,
            leftText(question, l.text),
            partnerOf(l.id) ? i + 1 : null,
            text(partnerOf(l.id)),
            held === l.id,
            () => pickLeft(l.id),
          ),
        )}
      </ul>
      <ul aria-label={question.shape === "label" ? "Word bank" : "Right"} className="flex flex-col gap-2">
        {right.map((r) => {
          const owner = leftOf(r.id);
          return item(r.id, r.text, owner ? left.findIndex((l) => l.id === owner) + 1 : null, text(owner), false, () =>
            pickRight(r.id),
          );
        })}
      </ul>
    </div>
  );
}

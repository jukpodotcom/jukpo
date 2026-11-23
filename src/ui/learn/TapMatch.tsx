/**
 * Match the pairs: two columns. Choose a left item, then a right one, and they
 * are paired (both show the same number); choose a paired item again to undo
 * its pair. Every control is a button, so Tab and Enter do all of it.
 *
 * The answer comes out only when every left item is paired: then `onChange`
 * gets the right ids in the left order (the key's own form); until then it
 * gets an empty list, so a half-made match can never be sent as an answer.
 */
import { useState } from "react";
import type { OptionId } from "../../core";
import { cx } from "../components/cx";
import type { TapProps } from "./TapChoose";

export function TapMatch({ question, layout, onChange, disabled }: TapProps) {
  // left id -> right id
  const [pairs, setPairs] = useState<ReadonlyMap<OptionId, OptionId>>(new Map());
  const [held, setHeld] = useState<OptionId | null>(null);
  if (layout.shape !== "match") return null;

  const set = (next: Map<OptionId, OptionId>) => {
    setPairs(next);
    onChange(layout.left.every((l) => next.has(l.id)) ? layout.left.map((l) => next.get(l.id) as OptionId) : []);
  };
  const number = (leftId: OptionId) => {
    const at = layout.left.findIndex((l) => l.id === leftId);
    return pairs.has(leftId) ? at + 1 : null;
  };
  const leftOf = (rightId: OptionId) => [...pairs].find(([, r]) => r === rightId)?.[0];

  const pickLeft = (id: OptionId) => {
    if (pairs.has(id)) {
      const next = new Map(pairs);
      next.delete(id);
      set(next);
      setHeld(null);
    } else setHeld(held === id ? null : id);
  };
  const pickRight = (id: OptionId) => {
    const owner = leftOf(id);
    if (!held) {
      if (owner) {
        const next = new Map(pairs);
        next.delete(owner);
        set(next);
      }
      return;
    }
    const next = new Map(pairs);
    if (owner) next.delete(owner);
    next.set(held, id);
    set(next);
    setHeld(null);
  };

  const item = (id: OptionId, text: string, n: number | null, active: boolean, onClick: () => void) => (
    <li key={id}>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={active || n !== null}
        onClick={onClick}
        className={cx(
          "flex w-full items-center gap-2.5 rounded-control border border-edge px-3 py-2 text-left text-body text-soft transition-colors hover:bg-hover disabled:pointer-events-none",
          (active || n !== null) && "border-ring bg-selected text-ink",
        )}
      >
        <span aria-hidden className={cx("inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border text-eyebrow tabular-nums", n !== null ? "border-ring text-ink" : "border-transparent")}>{n}</span>
        <span className="min-w-0 flex-1">{text}</span>
        {n !== null && <span className="sr-only">paired, {n}</span>}
      </button>
    </li>
  );

  return (
    <div role="group" aria-label={question.prompt} className="grid grid-cols-2 gap-x-6 gap-y-2">
      <ul aria-label="Left" className="flex flex-col gap-2">{layout.left.map((l) => item(l.id, l.text, number(l.id), held === l.id, () => pickLeft(l.id)))}</ul>
      <ul aria-label="Right" className="flex flex-col gap-2">
        {layout.right.map((r) => {
          const owner = leftOf(r.id);
          return item(r.id, r.text, owner ? number(owner) : null, false, () => pickRight(r.id));
        })}
      </ul>
    </div>
  );
}

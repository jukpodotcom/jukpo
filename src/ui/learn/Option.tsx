/**
 * One option of a tap question, as a row, before and after the answer. Every
 * shape (choose, spot, order, match) draws its options with this, so an option
 * looks and reads the same everywhere:
 * - asking: an indicator (a radio, a tick box, a number) and the text; the
 *   picked one has the ring border on the selected fill;
 * - answered: the verdict is on the row itself: the tone's icon in place of the
 *   indicator, a border in the tone's colour, a word at the right saying what
 *   the row is ("Your answer", "The right answer"), and the misconception
 *   under the text of the option it belongs to.
 *
 * Hides the look of every state. What a row's verdict is comes from the core
 * (`TapResult.marks`); the shapes only map it to an `OptionState`. The word at
 * the right also carries the verdict for screen readers (", right" or
 * ", wrong"), so it never rests on colour or the icon alone.
 */
import type { ReactNode } from "react";
import { ToneIcon, TONE_COLOUR, type Tone } from "../components/Marks";
import { cx } from "../components/cx";
import { ANSWERED } from "../app/words";

/**
 * How a row is drawn: "idle" or "picked" while asking; once answered, a tone ("right", "wrong"), "missed" (the right
 * answer, not picked) or "none" (neither).
 */
export type OptionState = "idle" | "picked" | "right" | "wrong" | "missed" | "none";

const answered = (s: OptionState) => s !== "idle" && s !== "picked";

/** The row's classes: a caller adds only its layout (a label, a button, a list item). */
export function optionClass(state: OptionState, interactive = true): string {
  return cx(
    "flex w-full items-start gap-2.5 rounded-control border px-3 py-2 text-left text-body transition-colors",
    state === "idle" && "border-edge text-soft",
    state === "picked" && "border-ring bg-selected text-ink",
    state === "right" && "border-sage-ink bg-[color-mix(in_srgb,var(--sage-ink)_8%,transparent)] text-ink",
    state === "wrong" && "border-danger bg-[color-mix(in_srgb,var(--danger)_7%,transparent)] text-ink",
    state === "missed" && "border-dashed border-sage-ink text-ink",
    state === "none" && "border-line text-faint",
    interactive && !answered(state)
      ? "cursor-pointer hover:bg-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 " +
          "has-[:focus-visible]:outline-[var(--focus)]"
      : "cursor-default",
  );
}

const TONE: Partial<Record<OptionState, Tone>> = { right: "right", wrong: "wrong", missed: "right" };

/**
 * The inside of a row: the indicator (or, once answered, the verdict's icon), the text with the misconception
 * under it, and the word at the right. `tag` is that word; `said` is what a screen reader hears after it.
 */
export function OptionContent({
  state,
  indicator,
  children,
  feedback,
  tag,
}: {
  state: OptionState;
  indicator: ReactNode;
  children: ReactNode;
  feedback?: string | null;
  tag?: string | null;
}) {
  const tone = TONE[state];
  return (
    <>
      <span aria-hidden className="flex h-5 w-4 shrink-0 items-center justify-center">
        {tone ? <ToneIcon tone={tone} className="size-3.5" /> : indicator}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span>{children}</span>
        {feedback && (
          <span data-testid="option-feedback" className="text-small text-soft">
            {feedback}
          </span>
        )}
      </span>
      {tag && (
        <span
          className="shrink-0 pt-px text-tiny font-medium leading-5"
          style={{ color: tone ? TONE_COLOUR[tone] : undefined }}
        >
          {tag}
          {tone && <span className="sr-only">{tone === "right" ? ANSWERED.saidRight : ANSWERED.saidWrong}</span>}
        </span>
      )}
    </>
  );
}

/** The radio of a choice: a ring, with a dot once picked. */
export function Radio({ on }: { on: boolean }) {
  return (
    <span
      className={cx("flex size-3.5 items-center justify-center rounded-full border", on ? "border-ink" : "border-edge")}
    >
      {on && <span className="size-1.5 rounded-full bg-ink" />}
    </span>
  );
}

/** The tick box of a spot: a rounded square, with a tick once picked. */
export function TickBox({ on }: { on: boolean }) {
  return (
    <span
      className={cx(
        "flex size-3.5 items-center justify-center rounded-[3px] border",
        on ? "border-ink bg-ink text-card" : "border-edge",
      )}
    >
      {on && (
        <svg viewBox="0 0 10 10" className="size-2.5" fill="none" stroke="currentColor" strokeWidth={1.8}>
          <path d="M2 5.2 4.1 7.2 8 3" />
        </svg>
      )}
    </span>
  );
}

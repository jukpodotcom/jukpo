/**
 * Small drawn things: the leaf sprout (the logo's two leaves, from its own
 * geometry) and the empty state built on it, a chip, the verdict chip, and the
 * filled-pill tabs.
 */
import { Check, Minus, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { cx } from "./cx";

/**
 * The two leaves, left sage and right peach, faint (half strength) so they sit quietly on the canvas; a Space passes
 * its own colour.
 */
export function Sprout({
  width = 64,
  left = "var(--sage)",
  right = "var(--peach)",
  leftOpacity = 0.6,
  rightOpacity = 0.6,
}: {
  width?: number;
  left?: string;
  right?: string;
  leftOpacity?: number;
  rightOpacity?: number;
}) {
  return (
    <svg aria-hidden viewBox="14 2 42 35" width={width} height={(width * 35) / 42}>
      <path
        fill={left}
        fillOpacity={leftOpacity}
        d="M35,35.54 C20.58,29.73 14.2,17.72 19.04,5.52 C31.86,8.33 38.24,20.34 35,35.54 Z"
      />
      <path
        fill={right}
        fillOpacity={rightOpacity}
        d="M35,33.54 C31.76,18.34 38.14,6.33 50.96,3.52 C55.8,15.72 49.42,27.73 35,33.54 Z"
      />
    </svg>
  );
}

/** A recessed canvas box with the sprout, a heading, a hint and (usually) the one primary button. */
export function EmptyState({
  heading,
  hint,
  height,
  children,
  className,
  testId,
}: {
  heading: string;
  hint?: string;
  height?: number;
  children?: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className={cx(
        "flex flex-col items-center justify-center rounded-panel border border-line bg-canvas px-6 py-8 text-center",
        className,
      )}
      style={height ? { minHeight: height } : undefined}
    >
      <Sprout width={68} />
      <h2 className="mt-3.5 text-title font-semibold">{heading}</h2>
      {hint && <p className="mt-1 max-w-[440px] text-body leading-[1.5] text-faint">{hint}</p>}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

/** A chip: 18 px, colour text on a 14% ground of that colour. */
export function Chip({ colour, children }: { colour: string; children: ReactNode }) {
  return (
    <span
      className="inline-flex h-4.5 items-center rounded-chip px-1.5 text-tiny font-medium"
      style={{ color: colour, background: `color-mix(in srgb, ${colour} 14%, transparent)` }}
    >
      {children}
    </span>
  );
}

/** How something went, in one of four tones. The tone owns the colour and the icon, so no caller picks either. */
export type Tone = "right" | "partly" | "wrong" | "pending";
export const TONE_COLOUR: Record<Tone, string> = {
  right: "var(--sage-ink)",
  partly: "var(--amber)",
  wrong: "var(--danger)",
  pending: "var(--faint)",
};
const TONE_ICON = { right: Check, partly: Minus, wrong: X, pending: null } as const;

/** The icon of a tone, at the size of the text beside it; hidden from screen readers (the word beside it says it). */
export function ToneIcon({ tone, className }: { tone: Tone; className?: string }) {
  const Icon = TONE_ICON[tone];
  return Icon ? (
    <Icon
      aria-hidden
      className={cx("size-3 shrink-0", className)}
      strokeWidth={2.5}
      style={{ color: TONE_COLOUR[tone] }}
    />
  ) : null;
}

/** A verdict: a chip with the tone's icon and a word ("Right", "Not yet"), so it never rests on colour alone. */
export function Verdict({ tone, children }: { tone: Tone; children: ReactNode }) {
  const colour = TONE_COLOUR[tone];
  return (
    <span
      className="inline-flex h-4.5 shrink-0 items-center gap-1 rounded-chip px-1.5 text-tiny font-medium"
      style={{ color: colour, background: `color-mix(in srgb, ${colour} 14%, transparent)` }}
    >
      <ToneIcon tone={tone} className="size-2.5" />
      {children}
    </span>
  );
}

/** One tab of a row of filled-pill tabs (the palette's style): 24 px, the chosen one on the `selected` fill. */
export function Tab({
  on,
  onClick,
  children,
  ...rest
}: { on: boolean; onClick(): void; children: ReactNode } & Record<string, unknown>) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      onClick={onClick}
      tabIndex={-1}
      className={cx(
        "h-6 rounded-chip px-2 text-small transition-colors",
        on ? "bg-selected font-medium text-ink" : "text-faint hover:bg-hover hover:text-ink",
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/**
 * Seconds a wait has taken, once it is long enough to notice: the one clock a wait shows. It counts from when it is
 * shown (when the learner began waiting), so a new wait (a new `key`) starts again at nothing, and work changing
 * underneath (a second try, the next call) never restarts it.
 */
export function Elapsed() {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSecs((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return secs >= 3 ? <span className="font-normal text-faint"> · {secs} s</span> : null;
}

/**
 * The steps of work the model is doing: a filled circle for each (a check once done, a dot for the one under way, empty
 * for those to come), the one under way in full strength and with how long it has taken. `note` follows the step it
 * names ("· 3 so far").
 */
export function Steps({
  labels,
  step,
  note,
  className,
}: {
  labels: readonly string[];
  step: number;
  note?: { at: number; text: string };
  className?: string;
}) {
  return (
    <ol aria-label="Progress" className={cx("flex flex-col gap-2.5", className)}>
      {labels.map((label, i) => (
        <li
          key={label}
          aria-current={i === step ? "step" : undefined}
          className={cx(
            "flex items-center gap-3",
            i === step ? "font-semibold text-ink" : i < step ? "text-soft" : "text-faint",
          )}
        >
          <span
            aria-hidden
            className={cx(
              "flex size-4 shrink-0 items-center justify-center rounded-full",
              i < step ? "bg-sage text-page" : i === step ? "border-2 border-sage" : "border border-soft",
            )}
          >
            {i < step ? (
              <Check className="size-2.5" strokeWidth={3} />
            ) : i === step ? (
              <span className="size-1.5 rounded-full bg-sage" />
            ) : null}
          </span>
          <span>
            {label}
            {note && note.at === i && step === i && <span className="font-normal text-faint"> · {note.text}</span>}
            {i === step && <Elapsed key={step} />}
          </span>
        </li>
      ))}
    </ol>
  );
}

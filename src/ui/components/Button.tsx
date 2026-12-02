/**
 * Buttons: the small set the window uses, all 28 px high with 12 px / 500
 * text. `primary` is the one action a view is for (monochrome: the fill is the
 * text colour; at most one per screen), `secondary` is bordered, `quiet` is a
 * ghost for rows' own controls and icon buttons, `danger` confirms a delete
 * (smaller, as it sits in a row). `icon` buttons are 22 px to look at and have
 * a 24 px hit area. A variant owns its whole look, so callers pass no sizes.
 */
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cx } from "./cx";

type Variant = "primary" | "secondary" | "quiet" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-primary text-primary-ink hover:opacity-90 disabled:bg-hover disabled:text-faint disabled:opacity-100",
  secondary: "border border-edge text-ink hover:bg-hover disabled:opacity-50",
  quiet:
    "font-normal text-faint hover:bg-hover hover:text-ink disabled:opacity-45 data-[state=open]:bg-hover " +
    "data-[state=open]:text-ink aria-pressed:bg-hover aria-pressed:text-ink aria-expanded:bg-hover " +
    "aria-expanded:text-ink",
  danger: "bg-danger text-danger-ink hover:opacity-90",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  /** An icon button: 22 px square (a 24 px hit area), and `aria-label` names it. */
  icon?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", icon = false, className, type = "button", ...rest },
  ref,
) {
  const small = variant === "danger";
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap text-small font-medium",
        "transition-colors disabled:pointer-events-none",
        icon
          ? "relative size-5.5 rounded-chip after:absolute after:-inset-px after:content-['']"
          : small
            ? "h-6 rounded-chip px-2"
            : "h-7 rounded-control px-2.5",
        VARIANTS[variant],
        className,
      )}
      {...rest}
    />
  );
});

/** The key shown inside a button ("Start ↵"): a small keycap. */
export function Keycap({ children }: { children: string }) {
  return (
    <kbd
      className={cx(
        "inline-flex h-4.5 items-center rounded-key border border-line bg-recessed px-1.5 font-mono text-eyebrow",
        "font-normal text-ink",
      )}
    >
      {children}
    </kbd>
  );
}

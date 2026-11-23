/**
 * Buttons: the small set the window uses. `primary` is the one action a view
 * is for, `secondary` the rest, `quiet` for icon buttons and rows' own
 * controls, `danger` for deleting. All have the control radius.
 */
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cx } from "./cx";

type Variant = "primary" | "secondary" | "quiet" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-sage text-on-accent hover:brightness-110",
  secondary: "border border-line-strong bg-panel text-ink hover:bg-hover",
  quiet: "text-soft hover:bg-hover hover:text-ink",
  danger: "bg-danger text-on-accent hover:brightness-110",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  /** An icon button: square, and `aria-label` names it. */
  icon?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = "secondary", icon = false, className, type = "button", ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx("inline-flex shrink-0 items-center justify-center gap-1.5 rounded-control text-sm transition-colors disabled:pointer-events-none disabled:opacity-50", icon ? "size-7" : "h-8 px-3", VARIANTS[variant], className)}
      {...rest}
    />
  );
});

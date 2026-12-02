/**
 * The mark that says "the model is working on this": a 3 × 3 grid of small ink
 * squares whose wavefront drives to the right, and Shimmer, a label whose ink
 * sweeps slowly across its words. Every wait draws the grid; only the one wait
 * line the learner is reading (Waiting's `what`) shimmers, so a screen never
 * has more than one moving label.
 *
 * What it hides: the cell timing (each cell's delay, the cycle) and the class
 * names `theme.css` animates. The motion itself lives there, as CSS only, so
 * Jukpo's own Reduce motion setting (`data-motion` on <html>) stops it: the
 * grid then holds its centre cell lit and the label is plain ink. Nothing here
 * reads the system's motion preference. Both are decoration: the grid is
 * hidden from assistive tech, and the caller's `role="status"` and words carry
 * the meaning.
 *
 * Adapted from Beautiful UI's LoadingState and Shimmer (MIT, © 2026 Shane Levine); see THIRD_PARTY_NOTICES.md.
 */
import type { ReactNode } from "react";
import { cx } from "./cx";

/** Each cell's delay in ms: column plus distance from the middle row, so the lit cells form a chevron moving right. */
const DELAYS = Array.from({ length: 9 }, (_, i) => ((i % 3) + Math.abs(Math.floor(i / 3) - 1)) * 90);

/** The grid, 15 px square, centred in the 14 px box the old spinner took so lines keep their place. */
export function WorkMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      data-testid="work-mark"
      className={cx("inline-flex size-3.5 shrink-0 items-center justify-center", className)}
    >
      <span className="work-mark">
        {DELAYS.map((d, i) => (
          <span key={i} style={{ animationDelay: `${d}ms` }} />
        ))}
      </span>
    </span>
  );
}

/** A label whose ink sweeps from soft to full and back; plain ink under Reduce motion and in forced colours. */
export function Shimmer({ children }: { children: ReactNode }) {
  return <span className="shimmer">{children}</span>;
}

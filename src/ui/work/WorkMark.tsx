/**
 * The mark that says "the model is working on this": a 3 × 3 grid of ink squares, and Shimmer, a label whose ink sweeps
 * across its words. Only the one wait line the learner is reading shimmers, so a screen never has two moving labels.
 * The motion is CSS only, so Jukpo's own Reduce motion setting stops it; both are decoration, the caller's words carry
 * it. Adapted from Beautiful UI's LoadingState and Shimmer (MIT, © 2026 Shane Levine); see THIRD_PARTY_NOTICES.md.
 */
import type { ReactNode } from "react";
import { cx } from "../components/cx";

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

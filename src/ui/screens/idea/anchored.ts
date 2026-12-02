/**
 * Where a small surface fixed beside some selected words goes: the selection
 * toolbar above them, the note beside a highlight under them.
 *
 * Hides: measuring the surface as it changes size, the gap kept from the
 * words and the window's edges, and falling back to the other side of the
 * words when the preferred one has no room. A surface gives its element,
 * the words' rect, the side it prefers and a size to assume before it is
 * measured, and is told its `top` and `left`.
 */
import { useLayoutEffect, useState, type RefObject } from "react";

const GAP = 6;

export function useAnchored(
  ref: RefObject<HTMLElement | null>,
  rect: DOMRect,
  prefer: "above" | "below",
  start: { w: number; h: number },
): { top: number; left: number } {
  const [size, setSize] = useState(start);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () =>
      setSize((s) =>
        s.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight },
      );
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);

  const above = rect.top - size.h - GAP;
  const below = rect.bottom + GAP;
  const top =
    prefer === "above"
      ? above >= GAP
        ? above
        : Math.min(below, window.innerHeight - size.h - GAP)
      : below + size.h <= window.innerHeight - GAP
        ? below
        : Math.max(GAP, above);
  const left = Math.max(GAP, Math.min(rect.left, window.innerWidth - size.w - GAP));
  return { top, left };
}

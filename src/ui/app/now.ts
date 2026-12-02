/** The window's clock for a screen that says how long ago something was: the pill's running seconds, a note's "2 h". */
import { useEffect, useState } from "react";

/**
 * The time now (the window's clock), every `every` ms (a second by default) while `ticking`, so a running call's
 * seconds count on.
 */
export function useNow(ticking: boolean, every = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, every);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [ticking, every]);
  return now;
}

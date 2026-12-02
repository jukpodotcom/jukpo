/**
 * Plan usage in words: what the Usage popover says about a provider's limits.
 * Pure.
 *
 * Hides how a window is named (five hours is the "Session", a week "Weekly", a
 * model's own limit names the model), how a reset is said ("resets in 2h 33m"),
 * and how near a limit is to full (`tone`).
 *
 * What a caller may rely on: every number said is the provider's own, rounded
 * to a whole percent; nothing is estimated, and a value the provider did not
 * give is left out of the words, never filled in.
 */
import type { UsageWindow } from "../port";

const HOUR = 60;
const DAY = 24 * HOUR;

/**
 * "Session" (five hours), "Weekly", "Weekly · Opus"; a length the provider did not give is the scope alone, or "Limit".
 */
export function windowName(w: UsageWindow): string {
  const m = w.minutes;
  const length =
    m === null
      ? null
      : m === 5 * HOUR
        ? "Session"
        : m === 7 * DAY
          ? "Weekly"
          : m === DAY
            ? "Daily"
            : m % DAY === 0
              ? `${m / DAY}-day`
              : m % HOUR === 0
                ? `${m / HOUR}-hour`
                : `${m}-minute`;
  return [length, w.scope].filter((x): x is string => x !== null).join(" · ") || "Limit";
}

/**
 * When the window starts again, from `now` (both in ms): "resets in 2h 33m", "resets in 4d 3h"; null if the provider
 * did not say.
 */
export function resetsIn(resetsAt: number | null, now: number): string | null {
  if (resetsAt === null) return null;
  const minutes = Math.ceil((resetsAt - now) / 60_000);
  if (minutes <= 0) return "resets now";
  if (minutes < HOUR) return `resets in ${minutes}m`;
  if (minutes < DAY)
    return `resets in ${Math.floor(minutes / HOUR)}h${minutes % HOUR > 0 ? ` ${minutes % HOUR}m` : ""}`;
  const days = Math.floor(minutes / DAY);
  const hours = Math.floor((minutes % DAY) / HOUR);
  return `resets in ${days}d${hours > 0 ? ` ${hours}h` : ""}`;
}

/** "42% used". */
export const usedText = (w: UsageWindow): string => `${Math.round(w.usedPercent)}% used`;

/** "42% used, resets in 2h": the window's use and, if said, its reset. */
export function windowUse(w: UsageWindow, now: number): string {
  const reset = resetsIn(w.resetsAt, now);
  return `${usedText(w)}${reset ? `, ${reset}` : ""}`;
}

/** How full a window is: "calm" below 80%, "near" from 80%, "full" at 100%. */
export const tone = (w: UsageWindow): "calm" | "near" | "full" =>
  w.usedPercent >= 100 ? "full" : w.usedPercent >= 80 ? "near" : "calm";

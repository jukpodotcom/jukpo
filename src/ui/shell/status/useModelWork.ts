/**
 * What the activity pill and the Usage popover read: the core's feed
 * (`core.models.work.activity`), a clock that ticks only while something shows it,
 * the providers in use and their names, and the plan usage. Every fact is the
 * core's; this file only decides when to ask again.
 *
 * Usage is asked for only while the popover is open (when it opens, and when a
 * call ends meanwhile); nothing reads it when nobody is looking. The main
 * process decides whether that means reading a provider again.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  providersInUse,
  type ActivityView,
  type ProviderId,
  type ProviderStatus,
  type ProviderUsage,
} from "../../../core";
import { core, modelSettings } from "../../app/core";
import { useAsync } from "../../app/useAsync";
export { useNow } from "../../app/now";

const activity = core.models.work.activity;

/** The feed, as it changes. */
export function useActivity(): ActivityView {
  return useSyncExternalStore(activity.subscribe, activity.view);
}

/** The id of the call that ended last: what "after a call" is keyed on. */
const lastEnded = (view: ActivityView): number | null => view.recent[0]?.id ?? null;

/** How often the providers in use are asked for while something shows them. */
const MODEL_EVERY = 15_000;

/** The providers in use before the first answer: none, and no word from them. */
const NOT_READ = { inUse: [], statuses: null };

/**
 * What each provider reports about its plan's usage (null until the first answer), and how to read one, or all, again
 * now.
 */
export function useUsage(): {
  readonly usage: readonly ProviderUsage[] | null;
  readonly refreshing: ReadonlySet<ProviderId>;
  refresh(ids: readonly ProviderId[]): void;
} {
  const ended = lastEnded(useActivity());
  const [usage, setUsage] = useAsync(() => core.models.settings.usage(), [ended]);
  const [refreshing, setRefreshing] = useState<ReadonlySet<ProviderId>>(new Set());
  const refresh = useCallback(
    (ids: readonly ProviderId[]) => {
      setRefreshing((r) => new Set([...r, ...ids]));
      for (const id of ids)
        void core.models.settings
          .usage(id)
          .then(setUsage, () => undefined)
          .finally(() => setRefreshing((r) => new Set([...r].filter((x) => x !== id))));
    },
    [setUsage],
  );
  return { usage, refreshing, refresh };
}

/**
 * The providers some tier or task points at (`providersInUse`), and what the providers last said; read again after each
 * call and on focus.
 */
export function useInUse(): {
  readonly inUse: readonly ProviderId[];
  readonly statuses: readonly ProviderStatus[] | null;
} {
  const ended = lastEnded(useActivity());
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    const again = () => setAsked((n) => n + 1);
    const timer = setInterval(again, MODEL_EVERY);
    window.addEventListener("focus", again);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", again);
    };
    // A call that ends asks at once, and the next timed ask is a full MODEL_EVERY after it.
  }, [ended]);
  const [state] = useAsync(
    () =>
      Promise.all([core.models.settings.tiers(), core.models.settings.taskSettings(), modelSettings.providers()]).then(
        ([tiers, settings, statuses]) => ({ inUse: providersInUse(tiers, settings), statuses }),
      ),
    [ended, asked],
  );
  return state ?? NOT_READ;
}

/** "11:50 PM", or "Fri 9:00 AM" beyond a day: the local time a limit resets. */
export function clockTime(at: number, now: number): string {
  return new Date(at).toLocaleString(
    [],
    at - now > 86_400_000
      ? { weekday: "short", hour: "numeric", minute: "2-digit" }
      : { hour: "numeric", minute: "2-digit" },
  );
}

/** "12 s", "3 min 05 s": how long a call has run or ran. */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

/** "just now", "4 min ago", "2 h ago": when a call ended. */
export function ago(ms: number): string {
  const min = Math.floor(ms / 60_000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ago`;
}

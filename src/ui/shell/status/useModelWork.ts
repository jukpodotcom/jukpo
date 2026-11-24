/**
 * What the activity pill and the Usage popover read: the core's feed
 * (`core.models.activity`), a clock that ticks only while something shows it,
 * the providers in use and their names, and the plan usage. Every fact is the
 * core's; this file only decides when to ask again.
 *
 * Usage is asked for only while the popover is open (when it opens, and when a
 * call ends meanwhile); nothing reads it when nobody is looking. The main
 * process decides whether that means reading a provider again.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { providersInUse, type ActivityView, type ProviderId, type ProviderStatus, type ProviderUsage } from "../../../core";
import { core } from "../../app/core";

const activity = core.models.activity;

/** The feed, as it changes. */
export function useActivity(): ActivityView {
  return useSyncExternalStore(activity.subscribe, activity.view);
}

/** The time now (the window's clock), every `every` ms (a second by default) while `ticking`, so a running call's seconds count on. */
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

/** The id of the call that ended last: what "after a call" is keyed on. */
const lastEnded = (view: ActivityView): number | null => view.recent[0]?.id ?? null;

/** How often the providers in use are asked for while something shows them. */
const MODEL_EVERY = 15_000;

/** What each provider reports about its plan's usage (null until the first answer), and how to read one, or all, again now. */
export function useUsage(): { readonly usage: readonly ProviderUsage[] | null; readonly refreshing: ReadonlySet<ProviderId>; refresh(ids: readonly ProviderId[]): void } {
  const ended = lastEnded(useActivity());
  const [usage, setUsage] = useState<readonly ProviderUsage[] | null>(null);
  const [refreshing, setRefreshing] = useState<ReadonlySet<ProviderId>>(new Set());
  useEffect(() => {
    let current = true;
    const ask = () => void core.models.usage().then((u) => current && setUsage(u), () => undefined);
    ask();
    return () => {
      current = false;
    };
  }, [ended]);
  const refresh = useCallback((ids: readonly ProviderId[]) => {
    setRefreshing((r) => new Set([...r, ...ids]));
    for (const id of ids)
      void core.models
        .usage(id)
        .then(setUsage, () => undefined)
        .finally(() => setRefreshing((r) => new Set([...r].filter((x) => x !== id))));
  }, []);
  return { usage, refreshing, refresh };
}

/** The providers some tier or task points at (`providersInUse`), and what the providers last said; read again after each call and on focus. */
export function useInUse(): { readonly inUse: readonly ProviderId[]; readonly statuses: readonly ProviderStatus[] | null } {
  const ended = lastEnded(useActivity());
  const [state, setState] = useState<{ inUse: readonly ProviderId[]; statuses: readonly ProviderStatus[] | null }>({ inUse: [], statuses: null });
  useEffect(() => {
    let current = true;
    const ask = () =>
      void Promise.all([core.models.tiers(), core.models.taskSettings(), core.models.providers()]).then(
        ([tiers, settings, statuses]) => current && setState({ inUse: providersInUse(tiers, settings), statuses }),
        () => undefined,
      );
    ask();
    const timer = setInterval(ask, MODEL_EVERY);
    window.addEventListener("focus", ask);
    return () => {
      current = false;
      clearInterval(timer);
      window.removeEventListener("focus", ask);
    };
  }, [ended]);
  return state;
}

/** "11:50 PM", or "Fri 9:00 AM" beyond a day: the local time a limit resets. */
export function clockTime(at: number, now: number): string {
  return new Date(at).toLocaleString([], at - now > 86_400_000 ? { weekday: "short", hour: "numeric", minute: "2-digit" } : { hour: "numeric", minute: "2-digit" });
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

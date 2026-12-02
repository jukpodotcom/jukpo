/**
 * The pause before work that failed is tried again, the one place that says how long: lesson work prepared ahead, an
 * independent check, upkeep that left a bank short, a withdrawn question's replacement. Each is a `Backoff` keyed by
 * what failed.
 *
 * Hides: the pause (`RETRY_FIRST_MS` after the first failure in a row, doubling with each one after it, never more than
 * an hour), the count of failures in a row and the moment each key may be tried again, and the shape they are saved in.
 *
 * What a caller may rely on: a key that never failed, or was cleared, is ready; a key that failed is not ready until
 * its pause is over; `clear` starts the count again. `saved` and `restore` round-trip the keys and their pauses (string
 * keys only, as a caller's file holds them); `restore` skips what it cannot read and never throws. `changed`, if given,
 * is told after each change (a failure, or a clear that removed a key), so a caller can keep the saved form up to date.
 */

import { isObject } from "../record/schema";

/** The pause after the first failure in a row; each one after it doubles it, up to the cap. */
export const RETRY_FIRST_MS = 30_000;
const RETRY_CAP_MS = 3_600_000;
const pause = (failures: number): number => Math.min(RETRY_CAP_MS, RETRY_FIRST_MS * 2 ** Math.max(0, failures - 1));

/** One key's failures in a row and when it may be tried again: the saved form. */
interface Held {
  readonly failures: number;
  readonly retryAt: number;
}

export interface Backoff<K> {
  /** `k` failed once more: it waits a pause that doubles with each failure in a row. */
  failed(k: K): void;
  /** Whether `k` may be tried now: it never failed since it was cleared, or its pause is over. */
  ready(k: K): boolean;
  /** `k` succeeded (or is gone): its next failure waits the first pause again. */
  clear(k: K): void;
  /** The keys waiting, and their pauses, as an object a file can hold. */
  saved(): Record<string, Held>;
  /**
   * Adds what `saved` gave (read back from a file): entries that are not a key's pause, or whose key `toKey` refuses
   * (null), are skipped.
   */
  restore(saved: unknown, toKey: (key: string) => K | null): void;
}

export function createBackoff<K>(now: () => number, changed: () => void = () => {}): Backoff<K> {
  const held = new Map<K, Held>();
  return {
    failed(k) {
      const failures = (held.get(k)?.failures ?? 0) + 1;
      held.set(k, { failures, retryAt: now() + pause(failures) });
      changed();
    },
    ready: (k) => now() >= (held.get(k)?.retryAt ?? 0),
    clear(k) {
      if (held.delete(k)) changed();
    },
    saved: () => Object.fromEntries([...held].map(([k, h]) => [String(k), h])),
    restore(saved, toKey) {
      if (!isObject(saved)) return;
      for (const [name, h] of Object.entries(saved)) {
        const k = toKey(name);
        if (k !== null && isObject(h) && typeof h.failures === "number" && typeof h.retryAt === "number")
          held.set(k, { failures: h.failures, retryAt: h.retryAt });
      }
    },
  };
}

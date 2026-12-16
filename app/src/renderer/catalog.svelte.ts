// Decomposed Svelte 5 catalog store reading Account and Space summaries (with SQLite counts) over Bridge.
import { createSubscriber } from "svelte/reactivity";
import type { AccountCatalog, Bridge } from "../bridge";
import { catalogOrder } from "./catalog-order.svelte";

export type CatalogStore = {
  readonly entries: AccountCatalog[];
  readonly loading: boolean;
  readonly error: string | undefined;
  /** Resolves once the newest refresh has settled, so callers never read entries older than their own call. */
  refresh(): Promise<void>;
  clearError(): void;
};

export function createCatalogStore(bridge: { spaces: Pick<Bridge["spaces"], "catalog"> }): CatalogStore {
  let rawEntries: AccountCatalog[] = [];
  let loading = true;
  let error: string | undefined = undefined;
  let requestVersion = 0;
  let latest: Promise<void> = Promise.resolve();
  let notify: (() => void) | undefined;
  const subscribe = createSubscriber((update) => {
    notify = update;
    return () => {
      notify = undefined;
    };
  });

  async function refresh(): Promise<void> {
    const version = ++requestVersion;
    const run = (async () => {
      try {
        const next = await bridge.spaces.catalog();
        if (version !== requestVersion) return;
        rawEntries = next;
        error = undefined;
        notify?.();
      } catch (err: unknown) {
        if (version !== requestVersion) return;
        error = err instanceof Error ? err.message : String(err);
        notify?.();
      } finally {
        if (version === requestVersion) {
          loading = false;
          notify?.();
        }
      }
    })();
    latest = run;
    let awaited = run;
    await awaited;
    while (latest !== awaited) {
      awaited = latest;
      await awaited;
    }
  }

  return {
    get entries() {
      subscribe();
      return catalogOrder.orderedEntries(rawEntries);
    },
    get loading() {
      subscribe();
      return loading;
    },
    get error() {
      subscribe();
      return error;
    },
    refresh,
    clearError() {
      error = undefined;
      notify?.();
    },
  };
}

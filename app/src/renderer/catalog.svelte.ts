// Decomposed Svelte 5 catalog store reading Account and Space summaries (with SQLite counts) over Bridge.
import type { AccountCatalog, Bridge } from "../bridge";
import { catalogOrder } from "./catalog-order.svelte";

export type CatalogStore = {
  readonly entries: AccountCatalog[];
  readonly loading: boolean;
  readonly error: string | undefined;
  refresh(): Promise<void>;
  clearError(): void;
};

export function createCatalogStore(bridge: Bridge): CatalogStore {
  let rawEntries = $state<AccountCatalog[]>([]);
  let loading = $state(true);
  let error = $state<string | undefined>(undefined);
  let requestVersion = 0;
  let latest: Promise<void> = Promise.resolve();

  const entries = $derived(catalogOrder.orderedEntries(rawEntries));

  async function refresh(): Promise<void> {
    const version = ++requestVersion;
    const run = (async () => {
      try {
        const next = await bridge.spaces.catalog();
        if (version !== requestVersion) return;
        rawEntries = next;
        error = undefined;
      } catch (err: unknown) {
        if (version !== requestVersion) return;
        error = err instanceof Error ? err.message : String(err);
      } finally {
        if (version === requestVersion) {
          loading = false;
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
      return entries;
    },
    get loading() {
      return loading;
    },
    get error() {
      return error;
    },
    refresh,
    clearError() {
      error = undefined;
    },
  };
}

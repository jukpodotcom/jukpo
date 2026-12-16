// Reactive localStorage-backed Account-group and per-Account Space ordering store.
import { createSubscriber } from "svelte/reactivity";
import type { AccountCatalog } from "../bridge";
import { moveIdInOrder, parseSavedOrder, sortByIds, type SavedCatalogOrder } from "./catalog-order";

const storageKey = "jukpo.space-order.v1";

function loadOrder(): SavedCatalogOrder {
  try {
    return parseSavedOrder(window.localStorage.getItem(storageKey));
  } catch {
    return { accounts: [], spaces: {} };
  }
}

function saveOrder(next: SavedCatalogOrder): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

let saved: SavedCatalogOrder = loadOrder();
let notify: (() => void) | undefined;
const subscribe = createSubscriber((update) => {
  notify = update;
  return () => {
    notify = undefined;
  };
});

export const catalogOrder = {
  orderedEntries(entries: readonly AccountCatalog[]): AccountCatalog[] {
    subscribe();
    return sortByIds(entries, (entry) => entry.accountId, saved.accounts).map((entry) => ({
      ...entry,
      spaces: sortByIds(entry.spaces, (space) => space.id, saved.spaces[entry.accountId]),
    }));
  },
  moveAccount(currentIds: readonly string[], fromId: string, targetId: string, position: "before" | "after"): void {
    const nextAccounts = moveIdInOrder(currentIds, fromId, targetId, position);
    saved = { ...saved, accounts: nextAccounts };
    saveOrder(saved);
    notify?.();
  },
  moveSpace(
    accountId: string,
    currentIds: readonly string[],
    fromId: string,
    targetId: string,
    position: "before" | "after",
  ): void {
    const nextIds = moveIdInOrder(currentIds, fromId, targetId, position);
    saved = { ...saved, spaces: { ...saved.spaces, [accountId]: nextIds } };
    saveOrder(saved);
    notify?.();
  },
};

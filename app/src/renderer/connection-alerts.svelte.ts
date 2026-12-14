// Shared dismissible connection alert state across Desktop and Mobile workspaces, re-arming once an Account reconnects.
import { SvelteMap } from "svelte/reactivity";
import type { AccountCatalog, ConnectionState } from "../bridge";
import { describeConnection } from "./format";

export type ActiveConnectionAlert = {
  accountId: string;
  state: ConnectionState;
  message: string;
  severity: "offline" | "error";
  showAccounts: boolean;
};

export function findConnectionAlert(
  candidates: readonly AccountCatalog[],
  dismissed: ReadonlyMap<string, ConnectionState>,
): ActiveConnectionAlert | undefined {
  for (const entry of candidates) {
    const banner = describeConnection(entry.connection, entry.account.serverName).banner;
    if (banner === undefined) continue;
    if (dismissed.get(entry.accountId) === entry.connection) continue;
    return { accountId: entry.accountId, state: entry.connection, ...banner };
  }
  return undefined;
}

export function rearmConnectedAlerts(
  entries: readonly AccountCatalog[],
  dismissed: Map<string, ConnectionState>,
): void {
  for (const entry of entries) {
    if (entry.connection === "connected") {
      dismissed.delete(entry.accountId);
    }
  }
}

export function createConnectionAlerts(
  allEntries: () => readonly AccountCatalog[],
  visibleEntries: () => readonly AccountCatalog[],
): {
  readonly current: ActiveConnectionAlert | undefined;
  dismiss(): void;
} {
  const dismissed = new SvelteMap<string, ConnectionState>();
  const current = $derived(findConnectionAlert(visibleEntries(), dismissed));

  $effect(() => {
    rearmConnectedAlerts(allEntries(), dismissed);
  });

  return {
    get current(): ActiveConnectionAlert | undefined {
      return current;
    },
    dismiss(): void {
      if (current !== undefined) {
        dismissed.set(current.accountId, current.state);
      }
    },
  };
}

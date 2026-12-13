// In-process Capacitor Bridge running the shared client engine over native (or browser fallback) storage and fetch.
import { Capacitor } from "@capacitor/core";
import { CapacitorSQLite } from "@capacitor-community/sqlite";
import { isWebAddress, type Bridge, type WorkspaceEvent } from "../bridge";
import { createAppClient } from "../client/app-client";
import { createMobileSecretStore } from "./secret-store";
import { createMobileSqlDriver, type CapacitorSqliteLike } from "./sql-driver";

async function openSqlite(): Promise<CapacitorSqliteLike> {
  if (Capacitor.getPlatform() !== "web") return CapacitorSQLite;
  const { openWebSqlite } = await import("./web-sqlite");
  return openWebSqlite("assets");
}

export async function createMobileBridge(): Promise<Bridge> {
  const listeners = new Set<(event: WorkspaceEvent) => void>();
  const client = await createAppClient({
    secrets: createMobileSecretStore(),
    sql: createMobileSqlDriver("jukpo", await openSqlite()),
    fetch: (url, init) => globalThis.fetch(url, init),
    // Deliver asynchronously, like Desktop IPC, so a throwing listener never interrupts the sync engine.
    onWorkspaceEvent: (event) => {
      for (const listener of listeners) queueMicrotask(() => listener(event));
    },
  });
  return {
    servers: client.servers,
    accounts: client.accounts,
    workspace: client.workspace,
    clipboard: {
      readText: () => navigator.clipboard.readText(),
    },
    web: {
      open: async (url) => {
        if (!isWebAddress(url)) throw new TypeError("Only https:// links can be opened.");
        window.open(url, "_blank", "noopener,noreferrer");
      },
    },
    onWorkspaceEvent(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    // A mobile OS suspends the app instead of closing a window, so there is no close to hold open.
    onBeforeClose: () => () => {},
  };
}

// In-process Capacitor Bridge running the shared client engine over native (or browser fallback) storage and fetch.
import { Capacitor } from "@capacitor/core";
import { CapacitorSQLite } from "@capacitor-community/sqlite";
import { isWebAddress, type Bridge, type WorkspaceEvent } from "../bridge";
import { createAppClient } from "../client/app-client";
import { sanitizeAttachmentFilename } from "../safe-extensions";
import { createMobileAttachmentStore } from "./attachment-store";
import { createMobileAttachments } from "./attachments";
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
    attachments: createMobileAttachmentStore(),
    fetch: (url, init) => globalThis.fetch(url, init),
    // Deliver asynchronously, like Desktop IPC, so a throwing listener never interrupts the sync engine.
    onWorkspaceEvent: (event) => {
      for (const listener of listeners) queueMicrotask(() => listener(event));
    },
  });
  const attachments = createMobileAttachments(client.attachments);
  // Logging out or leaving a Space emits catalog-changed; decrypted bytes the WebView may no longer read are freed.
  listeners.add((event) => {
    if (event.kind === "catalog-changed") void attachments.revokeUnreadable();
  });
  return {
    servers: client.servers,
    accounts: client.accounts,
    ...client.workspace,
    attachments,
    clipboard: {
      readText: () => navigator.clipboard.readText(),
    },
    files: {
      // The WebView offers a Blob download; Mobile's native share sheet arrives with its sharing UI (S4.4b).
      saveMarkdown: async (suggestedName, markdown) => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
        link.download = sanitizeAttachmentFilename(`${suggestedName.replace(/\.md$/i, "")}.md`);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 0);
        return { kind: "saved" };
      },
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
    // A mobile OS may end a hidden app without warning, so the work starts as soon as the page hides.
    onBeforeClose(task) {
      const run = (): void => {
        void task().catch(() => {});
      };
      const runIfHidden = (): void => {
        if (document.visibilityState === "hidden") run();
      };
      window.addEventListener("pagehide", run);
      document.addEventListener("visibilitychange", runIfHidden);
      return () => {
        window.removeEventListener("pagehide", run);
        document.removeEventListener("visibilitychange", runIfHidden);
      };
    },
  };
}

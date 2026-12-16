// Composes auth, SQLite store, sync engine, and workspace service into one platform-free client engine.
import type { AccountsBridge, ServersBridge, WorkspaceBridge, WorkspaceEvent } from "../bridge";
import { createAuthClient } from "./auth-client";
import type { AttachmentStore, HttpClient, SecretStore, SqlDriver } from "./ports";
import { createSessionVault, type AccountMetadata } from "./sessions";
import { openStore } from "./store";
import { createSyncEngine } from "./sync";
import { createWorkspaceClient, type ClientAttachments } from "./workspace-client";

export type AppClientDeps = {
  secrets: SecretStore;
  sql: SqlDriver;
  attachments: AttachmentStore;
  fetch: HttpClient;
  onWorkspaceEvent?: (event: WorkspaceEvent) => void;
  onSyncError?: (accountId: string, error: unknown) => void;
  /** Called before a removed Space's Attachment files are deleted, so the shell can drop what it derived. */
  onSpaceRemoved?: (spaceId: string) => Promise<void> | void;
  /** The clock sync and the Lease lock read (D7); the system clock unless a test sets it. */
  now?: () => number;
};

export type AppClient = {
  servers: ServersBridge;
  accounts: AccountsBridge;
  workspace: WorkspaceBridge;
  attachments: ClientAttachments;
  close(): Promise<void>;
};

export async function createAppClient({
  secrets,
  sql,
  attachments,
  fetch,
  onWorkspaceEvent,
  onSyncError,
  onSpaceRemoved,
  now = Date.now,
}: AppClientDeps): Promise<AppClient> {
  const vault = createSessionVault(secrets);
  const store = await openStore(sql);
  const emit = (event: WorkspaceEvent): void => {
    onWorkspaceEvent?.(event);
  };
  const sync = createSyncEngine({
    store,
    attachments,
    fetch,
    now,
    onSpaceRemoved,
    onSpaceUpdated: (_accountId, spaceId) => {
      emit({ kind: "space-changed", spaceId });
      emit({ kind: "catalog-changed" });
    },
    onNoteUpdated: (_accountId, spaceId, noteId, update) => {
      emit({ kind: "note-updated", spaceId, noteId, update });
    },
    onConnectionChange: () => {
      emit({ kind: "catalog-changed" });
    },
    onAccountMetadata: (accountId, metadata) => {
      void (async () => {
        const stored = await store.accounts.get(accountId);
        if (stored === undefined) return;
        const { serverOrigin, username } = stored;
        if (await vault.updateMetadata(serverOrigin, username, metadata)) {
          await keepAccountMetadata(serverOrigin, username, metadata);
        }
      })().catch((error: unknown) => onSyncError?.(accountId, error));
    },
    onError: onSyncError,
  });
  // The vault names the Accounts the catalog shows, so once it saves new metadata, SQLite and the App follow.
  async function keepAccountMetadata(origin: string, username: string, metadata: AccountMetadata): Promise<void> {
    if (metadata.serverName !== undefined) await store.accounts.updateServerName(origin, metadata.serverName);
    const own = (await store.accounts.list()).find((a) => a.serverOrigin === origin && a.username === username);
    if (own !== undefined) {
      await store.accounts.updateSyncState(own.id, { displayName: metadata.displayName, role: metadata.role });
    }
    emit({ kind: "catalog-changed" });
  }
  const auth = createAuthClient({ secrets, fetch, vault, onAccountChanged: keepAccountMetadata });
  const workspace = createWorkspaceClient({ store, attachments, vault, sync, emitEvent: emit, onSpaceRemoved, now });
  // Runs before any sync can write files; a failed sweep only leaves orphan files for the next start.
  await workspace.sweepAbandoned().catch(() => undefined);

  const servers: ServersBridge = {
    ...auth.servers,
    async setUp(origin, setup) {
      const result = await auth.servers.setUp(origin, setup);
      if (result.kind === "ok") emit({ kind: "catalog-changed" });
      return result;
    },
    async join(origin, token, newcomer) {
      const result = await auth.servers.join(origin, token, newcomer);
      if (result.kind === "ok") emit({ kind: "catalog-changed" });
      return result;
    },
    async logIn(origin, username, password) {
      const result = await auth.servers.logIn(origin, username, password);
      if (result.kind === "ok") {
        workspace.stopAccount(origin, result.account.username);
        emit({ kind: "catalog-changed" });
      }
      return result;
    },
    async reset(origin, username, recoveryKey, password) {
      const result = await auth.servers.reset(origin, username, recoveryKey, password);
      if (result.kind === "ok") {
        workspace.stopAccount(origin, result.account.username);
        emit({ kind: "catalog-changed" });
      }
      return result;
    },
  };

  const accounts: AccountsBridge = {
    ...auth.accounts,
    async logOut(origin, username) {
      workspace.stopAccount(origin, username);
      const remaining = await auth.accounts.logOut(origin, username);
      emit({ kind: "catalog-changed" });
      return remaining;
    },
  };

  return {
    servers,
    accounts,
    workspace: workspace.bridge,
    attachments: workspace.attachments,
    async close() {
      workspace.stopAll();
      await store.close();
    },
  };
}

// Composes auth, SQLite store, sync engine, and workspace service into one platform-free client engine.
import type { AccountsBridge, ServersBridge, WorkspaceBridge, WorkspaceEvent } from "../bridge";
import { createAuthClient } from "./auth-client";
import type { AttachmentStore, HttpClient, SecretStore, SqlDriver } from "./ports";
import { createSessionVault, type DirectoryPersonMetadata } from "./sessions";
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
  type OriginOrder = { seq: number; applied: number };
  const originOrders = new Map<string, OriginOrder>();
  const orderOf = (origin: string): OriginOrder => {
    let order = originOrders.get(origin);
    if (order === undefined) {
      order = { seq: 0, applied: 0 };
      originOrders.set(origin, order);
    }
    return order;
  };
  const beginMetadataRead = (origin: string): number => ++orderOf(origin).seq;
  const isMetadataCurrent = (origin: string, ticket: number): boolean => ticket >= orderOf(origin).applied;
  const claimMetadataRead = (origin: string, ticket: number): void => {
    const order = orderOf(origin);
    if (ticket > order.applied) order.applied = ticket;
  };
  const claimMetadataWrite = (origin: string): void => {
    const order = orderOf(origin);
    order.applied = ++order.seq;
  };
  let metadataQueue: Promise<void> = Promise.resolve();
  const serializeMetadata = <T>(work: () => Promise<T>): Promise<T> => {
    const next = metadataQueue.then(work, work);
    metadataQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
  async function reconcileServerNameInStore(origin: string, serverName: string): Promise<boolean> {
    const accounts = await store.accounts.list();
    if (!accounts.some((account) => account.serverOrigin === origin && account.serverName !== serverName)) {
      return false;
    }
    await store.accounts.updateServerName(origin, serverName);
    return true;
  }
  async function reconcileDirectoryInStore(
    origin: string,
    serverName: string,
    users: readonly DirectoryPersonMetadata[],
  ): Promise<boolean> {
    const accounts = (await store.accounts.list()).filter((account) => account.serverOrigin === origin);
    if (accounts.length === 0) return false;
    let changed = false;
    if (accounts.some((account) => account.serverName !== serverName)) {
      await store.accounts.updateServerName(origin, serverName);
      changed = true;
    }
    const byUsername = new Map(users.map((user) => [user.username, user]));
    for (const account of accounts) {
      const person = byUsername.get(account.username);
      if (person === undefined) continue;
      if (account.displayName !== person.displayName || account.role !== person.role) {
        await store.accounts.updateSyncState(account.id, { displayName: person.displayName, role: person.role });
        changed = true;
      }
    }
    return changed;
  }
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
    beginMetadataRead,
    isMetadataCurrent,
    onAccountMetadata: (accountId, metadata, ticket) => {
      void serializeMetadata(async () => {
        const stored = await store.accounts.get(accountId);
        if (stored === undefined) return;
        const { serverOrigin, username } = stored;
        if (ticket !== undefined && !isMetadataCurrent(serverOrigin, ticket)) return;
        const vaultChanged = await vault.updateMetadata(serverOrigin, username, metadata);
        if (ticket !== undefined && !isMetadataCurrent(serverOrigin, ticket)) return;
        let storeChanged = false;
        if (metadata.serverName !== undefined) {
          storeChanged = (await reconcileServerNameInStore(serverOrigin, metadata.serverName)) || storeChanged;
        }
        const displayNameChanged = metadata.displayName !== undefined && stored.displayName !== metadata.displayName;
        const roleChanged = metadata.role !== undefined && stored.role !== metadata.role;
        if (displayNameChanged || roleChanged) {
          await store.accounts.updateSyncState(stored.id, {
            ...(displayNameChanged ? { displayName: metadata.displayName } : {}),
            ...(roleChanged ? { role: metadata.role } : {}),
          });
          storeChanged = true;
        }
        if (ticket !== undefined) claimMetadataRead(serverOrigin, ticket);
        if (vaultChanged || storeChanged) emit({ kind: "catalog-changed" });
      }).catch((error: unknown) => onSyncError?.(accountId, error));
    },
    onError: onSyncError,
  });
  const auth = createAuthClient({
    secrets,
    fetch,
    vault,
    beginMetadataRead,
    syncDirectory: (origin, serverName, users, order) => {
      if (order.kind === "write") claimMetadataWrite(origin);
      return serializeMetadata(async () => {
        if (order.kind === "read" && !isMetadataCurrent(origin, order.ticket)) return;
        const vaultChanges = await vault.syncServerDirectory(origin, serverName, users);
        if (order.kind === "read" && !isMetadataCurrent(origin, order.ticket)) return;
        const storeChanged = await reconcileDirectoryInStore(origin, serverName, users);
        if (order.kind === "read") claimMetadataRead(origin, order.ticket);
        if (vaultChanges.length > 0 || storeChanged) emit({ kind: "catalog-changed" });
      });
    },
  });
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

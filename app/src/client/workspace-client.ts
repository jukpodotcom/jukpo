// Platform-free workspace service coordinating SQLite store, SessionVault, and SyncEngine behind WorkspaceBridge.
import type {
  Account,
  AccountCatalog,
  FolderSummary,
  NoteSnapshot,
  NoteSummary,
  SpaceContents,
  SpaceLook,
  SpaceLookChange,
  SpaceRole,
  SpaceSummary,
  TreeItem,
  WorkspaceBridge,
  WorkspaceEvent,
} from "../bridge";
import { normalizeSpaceColor } from "../space-look";
import type { SessionVault } from "./sessions";
import type { AccountSpaceSummary, StoredFolder, StoredNoteSummary, Store } from "./store";
import type { SyncEngine } from "./sync";

export type WorkspaceClientDeps = {
  store: Store;
  vault: SessionVault;
  sync: SyncEngine;
  emitEvent: (event: WorkspaceEvent) => void;
};

export type WorkspaceClient = WorkspaceBridge & {
  stopAccount(origin: string, username: string): void;
  stopAll(): void;
};

const accountKey = (origin: string, username: string): string => `${origin}\n${username}`;

export function createWorkspaceClient({ store, vault, sync, emitEvent }: WorkspaceClientDeps): WorkspaceClient {
  const followed = new Map<string, string>();
  const pendingFollows = new Map<string, Promise<string | undefined>>();
  const generations = new Map<string, number>();
  let closed = false;

  const currentGeneration = (key: string): number => generations.get(key) ?? 0;

  const bumpGeneration = (key: string): number => {
    const next = currentGeneration(key) + 1;
    generations.set(key, next);
    return next;
  };

  function isActiveAccountId(accountId: string): boolean {
    for (const id of followed.values()) {
      if (id === accountId) return true;
    }
    return false;
  }

  async function requireSpaceRole(accountId: string, spaceId: string, allowed: readonly SpaceRole[]): Promise<void> {
    if (!isActiveAccountId(accountId)) {
      throw new Error("This account is not signed in.");
    }
    const spaces = await store.spaces.listForAccount(accountId);
    if (!isActiveAccountId(accountId)) {
      throw new Error("This account is not signed in.");
    }
    const match = spaces.find((space) => space.id === spaceId);
    if (match === undefined) {
      throw new Error("This account does not have access to that space.");
    }
    if (!allowed.includes(match.role)) {
      throw new Error("You don't have permission to make that change in this space.");
    }
  }

  async function hasSpaceAccess(spaceId: string): Promise<boolean> {
    for (const accountId of followed.values()) {
      const spaces = await store.spaces.listForAccount(accountId);
      if (!isActiveAccountId(accountId)) continue;
      if (spaces.some((space) => space.id === spaceId)) {
        return true;
      }
    }
    return false;
  }

  async function requireSpaceAccess(spaceId: string): Promise<void> {
    if (!(await hasSpaceAccess(spaceId))) {
      throw new Error("This account does not have access to that space.");
    }
  }

  async function ensureAccountFollowed(account: Account): Promise<string | undefined> {
    if (closed) return undefined;
    const key = accountKey(account.serverAddress, account.username);
    const existing = followed.get(key);
    if (existing !== undefined) return existing;

    const inflight = pendingFollows.get(key);
    if (inflight !== undefined) return inflight;

    const generation = currentGeneration(key);
    const work = (async (): Promise<string | undefined> => {
      const session = await vault.session(account.serverAddress, account.username);
      if (session === undefined || closed || currentGeneration(key) !== generation) return undefined;

      const stored = await store.accounts.upsert({
        id: crypto.randomUUID(),
        serverOrigin: account.serverAddress,
        serverName: account.serverName,
        userId: session.userId,
        username: account.username,
        displayName: account.displayName,
        role: account.role,
      });
      if (closed || currentGeneration(key) !== generation) return undefined;

      // The vault and SQLite determine local access. Sync reports snapshot errors and retries via /events.
      followed.set(key, stored.id);
      void sync
        .follow({
          accountId: stored.id,
          serverOrigin: account.serverAddress,
          userId: session.userId,
          username: account.username,
          token: session.token,
          keys: session.keys,
        })
        .catch(() => {});
      return stored.id;
    })();

    pendingFollows.set(key, work);
    try {
      return await work;
    } finally {
      if (pendingFollows.get(key) === work) {
        pendingFollows.delete(key);
      }
    }
  }

  async function syncAccounts(): Promise<Account[]> {
    if (closed) return [];
    const activeAccounts = await vault.list();
    const activeKeys = new Set(activeAccounts.map((account) => accountKey(account.serverAddress, account.username)));

    for (const [key, accountId] of followed.entries()) {
      if (!activeKeys.has(key)) {
        bumpGeneration(key);
        pendingFollows.delete(key);
        sync.stop(accountId);
        followed.delete(key);
      }
    }

    for (const account of activeAccounts) {
      await ensureAccountFollowed(account);
    }
    return activeAccounts;
  }

  function stopAccount(origin: string, username: string): void {
    const key = accountKey(origin, username);
    bumpGeneration(key);
    pendingFollows.delete(key);
    const accountId = followed.get(key);
    if (accountId !== undefined) {
      sync.stop(accountId);
      followed.delete(key);
    }
  }

  return {
    stopAccount,
    stopAll() {
      closed = true;
      for (const key of followed.keys()) {
        bumpGeneration(key);
      }
      sync.stopAll();
      pendingFollows.clear();
      followed.clear();
    },

    async catalog(): Promise<AccountCatalog[]> {
      const activeAccounts = await syncAccounts();
      const result: AccountCatalog[] = [];
      for (const account of activeAccounts) {
        const key = accountKey(account.serverAddress, account.username);
        const accountId = followed.get(key);
        if (accountId === undefined) continue;
        const spaces = await store.spaces.listForAccount(accountId);
        if (followed.get(key) !== accountId) continue;
        result.push({
          accountId,
          account,
          spaces: spaces.map(toSpaceSummary),
        });
      }
      return result;
    },

    async createSpace(accountId: string, name: string, look?: Partial<SpaceLook>): Promise<SpaceSummary> {
      const trimmed = name.trim();
      if (trimmed.length === 0) throw new RangeError("Space name cannot be blank.");
      if (!isActiveAccountId(accountId)) throw new Error("This account is not signed in.");
      const account = await store.accounts.get(accountId);
      if (account === undefined) throw new Error(`Unknown account: ${accountId}`);
      const created = await store.spaces.create({
        id: crypto.randomUUID(),
        accountId,
        serverOrigin: account.serverOrigin,
        role: "owner",
        name: trimmed,
        color: look?.color ?? null,
        icon: look?.icon ?? null,
      });
      void sync.syncNow(accountId).catch(() => {});
      emitEvent({ kind: "catalog-changed" });
      return {
        id: created.id,
        accountId,
        serverAddress: created.serverOrigin,
        name: created.name,
        color: normalizeSpaceColor(created.color),
        icon: created.icon,
        role: "owner",
        folderCount: 0,
        noteCount: 0,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
      };
    },

    async updateSpaceLook(accountId: string, spaceId: string, change: SpaceLookChange): Promise<void> {
      await requireSpaceRole(accountId, spaceId, ["owner"]);
      const normalized: SpaceLookChange = {};
      if (change.name !== undefined) {
        const trimmed = change.name.trim();
        if (trimmed.length === 0) throw new RangeError("Space name cannot be blank.");
        normalized.name = trimmed;
      }
      if (change.color !== undefined) normalized.color = change.color;
      if (change.icon !== undefined) normalized.icon = change.icon;
      const changed = await store.spaces.updateNameAndLook(accountId, spaceId, normalized);
      if (changed) {
        sync.notifyLocalEdit(accountId, spaceId);
        emitEvent({ kind: "catalog-changed" });
        emitEvent({ kind: "space-changed", spaceId });
      }
    },

    async loadSpace(spaceId: string): Promise<SpaceContents> {
      await requireSpaceAccess(spaceId);
      const [folders, notes] = await Promise.all([store.folders.list(spaceId), store.notes.list(spaceId)]);
      await requireSpaceAccess(spaceId);
      return {
        spaceId,
        folders: folders.map(toFolderSummary),
        notes: notes.map(toNoteSummary),
      };
    },

    async loadNote(spaceId: string, noteId: string): Promise<NoteSnapshot | undefined> {
      await requireSpaceAccess(spaceId);
      const note = await store.notes.get(spaceId, noteId);
      await requireSpaceAccess(spaceId);
      if (note === undefined || note.erased) return undefined;
      return { spaceId, id: note.id, title: note.title, state: note.state, updatedAt: note.updatedAt };
    },

    async createFolder(
      accountId: string,
      spaceId: string,
      parentId: string | null,
      name: string,
    ): Promise<FolderSummary> {
      await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
      const trimmed = name.trim();
      if (trimmed.length === 0) throw new RangeError("Folder name cannot be blank.");
      const created = await store.folders.create(accountId, spaceId, { parentId, name: trimmed });
      sync.notifyLocalEdit(accountId, spaceId);
      emitEvent({ kind: "space-changed", spaceId });
      emitEvent({ kind: "catalog-changed" });
      return toFolderSummary(created);
    },

    async renameFolder(accountId: string, spaceId: string, folderId: string, name: string): Promise<void> {
      await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
      const trimmed = name.trim();
      if (trimmed.length === 0) throw new RangeError("Folder name cannot be blank.");
      const changed = await store.folders.rename(accountId, spaceId, folderId, trimmed);
      if (changed) {
        sync.notifyLocalEdit(accountId, spaceId);
        emitEvent({ kind: "space-changed", spaceId });
      }
    },

    async createNote(
      accountId: string,
      spaceId: string,
      parentId: string | null,
      title?: string,
    ): Promise<NoteSummary> {
      await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
      const created = await store.notes.create(accountId, spaceId, {
        parentId,
        ...(title !== undefined ? { title } : {}),
      });
      sync.notifyLocalEdit(accountId, spaceId);
      emitEvent({ kind: "space-changed", spaceId });
      emitEvent({ kind: "catalog-changed" });
      return toNoteSummary(created);
    },

    async saveNoteUpdate(accountId: string, spaceId: string, noteId: string, update: Uint8Array): Promise<void> {
      await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
      if (update.length === 0) throw new RangeError("A note update cannot be empty.");
      const before = await store.notes.get(spaceId, noteId);
      if (before === undefined || before.erased) throw new Error("That note no longer exists.");
      const saved = await store.notes.saveLocalUpdate(accountId, spaceId, noteId, update);
      sync.notifyLocalEdit(accountId, spaceId);
      // Body keystrokes leave the Space's tree unchanged, so only a new title or an edit-beats-delete restore reloads it.
      const restored = before.deletedAt !== null && saved.deletedAt === null;
      if (saved.title !== before.title || restored) {
        emitEvent({ kind: "space-changed", spaceId });
      }
      if (restored) {
        emitEvent({ kind: "catalog-changed" });
      }
    },

    async moveItem(accountId: string, spaceId: string, item: TreeItem, parentId: string | null): Promise<void> {
      await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
      const changed =
        item.kind === "folder"
          ? await store.folders.move(accountId, spaceId, item.id, parentId)
          : await store.notes.move(accountId, spaceId, item.id, parentId);
      if (changed) {
        sync.notifyLocalEdit(accountId, spaceId);
        emitEvent({ kind: "space-changed", spaceId });
      }
    },

    async setItemIcon(accountId: string, spaceId: string, item: TreeItem, icon: string | null): Promise<void> {
      await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
      const changed =
        item.kind === "folder"
          ? await store.folders.setIcon(accountId, spaceId, item.id, icon)
          : await store.notes.setIcon(accountId, spaceId, item.id, icon);
      if (changed) {
        sync.notifyLocalEdit(accountId, spaceId);
        emitEvent({ kind: "space-changed", spaceId });
      }
    },

    async deleteItem(accountId: string, spaceId: string, item: TreeItem): Promise<void> {
      await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
      const changed =
        item.kind === "folder"
          ? await store.folders.delete(accountId, spaceId, item.id)
          : await store.notes.delete(accountId, spaceId, item.id);
      if (changed) {
        sync.notifyLocalEdit(accountId, spaceId);
        emitEvent({ kind: "space-changed", spaceId });
        emitEvent({ kind: "catalog-changed" });
      }
    },
  };
}

function toSpaceSummary(row: AccountSpaceSummary): SpaceSummary {
  return {
    id: row.id,
    accountId: row.accountId,
    serverAddress: row.serverOrigin,
    name: row.name,
    color: normalizeSpaceColor(row.color),
    icon: row.icon,
    role: row.role,
    folderCount: row.folderCount,
    noteCount: row.noteCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toFolderSummary(row: StoredFolder): FolderSummary {
  return {
    id: row.id,
    spaceId: row.spaceId,
    parentId: row.parentId,
    name: row.name,
    icon: row.icon,
    createdAt: row.createdAt,
  };
}

function toNoteSummary(row: StoredNoteSummary): NoteSummary {
  return {
    id: row.id,
    spaceId: row.spaceId,
    parentId: row.parentId,
    title: row.title,
    icon: row.icon,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

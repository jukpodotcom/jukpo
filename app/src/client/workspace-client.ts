// Platform-free workspace service coordinating SQLite store, SessionVault, SyncEngine, and local Attachment files.
import { isUuid } from "@jukpo/core";
import { attachmentFits } from "@jukpo/core/attachment";
import {
  evaluateBase,
  parseBase,
  valueToString,
  type BaseDefinition,
  type BaseRecord,
  type BaseRow,
  type BaseValue,
} from "@jukpo/core/bases";
import {
  canChangeComment,
  canResolveCommentThread,
  encodeCommentPayload,
  maxCommentBodyLength,
  normalizeCommentBody,
  type CommentEventPayload,
} from "@jukpo/core/comments";
import { NoteDoc, type NoteKind, type PropertyType } from "@jukpo/core/note-doc";
import { diffVersionSnapshot, encodeVersionPayload, type VersionSnapshot } from "@jukpo/core/versions";
import {
  isCommentAnchor,
  isCommentStatus,
  spaceRefusalMessages,
  type Account,
  type AccountCatalog,
  type AttachmentSummary,
  type BaseCellValue,
  type BaseColumnSpec,
  type BaseQueryRequestOptions,
  type BaseQueryResponse,
  type BaseResultRow,
  type CommentThreadSummary,
  type FolderSummary,
  type MemberChange,
  type MemberUpdateResult,
  type NewAttachment,
  type NoteSnapshot,
  type NoteSummary,
  type PropertyKeySuggestion,
  type RecentPage,
  type RecentPageFilter,
  type RefusedEdits,
  type SearchResult,
  type ShareablePerson,
  type SpaceContents,
  type SpaceLook,
  type SpaceLookChange,
  type SpaceMember,
  type SpaceRole,
  type SpaceSummary,
  type SpaceTask,
  type TrashItem,
  type TreeItem,
  type VersionSummary,
  type WorkspaceBridge,
  type WorkspaceEvent,
} from "../bridge";
import { normalizeSpaceColor } from "../space-look";
import { createLeaseGuard } from "./lease";
import type { AttachmentStore } from "./ports";
import type { SessionVault } from "./sessions";
import type {
  AccountSpaceSummary,
  DroppedFiles,
  StoredAttachment,
  StoredCommentThread,
  StoredFolder,
  StoredNoteSummary,
  StoredVersion,
  StoredVersionSummary,
  Store,
} from "./store";
import type { DownloadResult, SyncEngine } from "./sync";
import { createVersionScheduler } from "./version-scheduler";

export type WorkspaceClientDeps = {
  store: Store;
  attachments: AttachmentStore;
  vault: SessionVault;
  sync: SyncEngine;
  emitEvent: (event: WorkspaceEvent) => void;
  /** Called before a Space's Attachment files are deleted, so a shell can delete what it derived from them. */
  onSpaceRemoved?: (spaceId: string) => Promise<void> | void;
  /** The clock the Lease lock reads (D7). */
  now?: () => number;
};

/** An Attachment held on this Device, with its decrypted bytes. */
export type LocalAttachment = { spaceId: string; id: string; name: string; mime: string; data: Uint8Array };

/** The platform-free half of AttachmentsBridge; each shell adds rendering, opening, and saving. */
export type ClientAttachments = {
  add(accountId: string, spaceId: string, noteId: string, file: NewAttachment): Promise<AttachmentSummary>;
  get(spaceId: string, attachmentId: string): Promise<AttachmentSummary | undefined>;
  /** Downloads the Attachment when needed; throws when it cannot be fetched or fails verification. */
  read(spaceId: string, attachmentId: string): Promise<LocalAttachment>;
  discard(spaceId: string, attachmentId: string): Promise<void>;
};

export type WorkspaceClient = {
  bridge: WorkspaceBridge;
  attachments: ClientAttachments;
  /** Deletes the Account's local copy of the Space, and the Space's files once no Account on this Device holds it. */
  forgetSpace(accountId: string, spaceId: string): Promise<void>;
  /** Deletes the Account from this Device with its pending uploads and every Space only it held. */
  forgetAccount(accountId: string): Promise<void>;
  /**
   * Deletes local Attachments nothing can use any more, such as after a crash or a quit mid-insert: the files of Spaces
   * SQLite no longer has, and staged Attachments no saved Note shows.
   */
  sweepAbandoned(): Promise<void>;
  stopAccount(origin: string, username: string): void;
  /** Saves every Page edited since its last Version, then stops following every Account, as the App quits. */
  close(): Promise<void>;
};

const defaultSearchLimit = 20;
const maxSearchLimit = 50;
const defaultRecentLimit = 30;
const maxRecentLimit = 100;

const accountKey = (origin: string, username: string): string => `${origin}\n${username}`;

export function createWorkspaceClient({
  store,
  attachments: files,
  vault,
  sync,
  emitEvent,
  onSpaceRemoved,
  now = Date.now,
}: WorkspaceClientDeps): WorkspaceClient {
  const followed = new Map<string, string>();
  const lease = createLeaseGuard({
    store,
    isPassword: (origin, username, password) => vault.isPassword(origin, username, password),
    activeAccountIds: () => new Set(followed.values()),
    now,
  });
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

  /** Resolves the signed-in Account's hold on a Space it may change in a role in `allowed`, or throws. */
  async function requireSpaceRole(
    accountId: string,
    spaceId: string,
    allowed: readonly SpaceRole[],
  ): Promise<AccountSpaceSummary> {
    if (!isActiveAccountId(accountId)) {
      throw new Error(spaceRefusalMessages.notSignedIn);
    }
    const match = await store.spaces.getForAccount(accountId, spaceId);
    if (!isActiveAccountId(accountId)) {
      throw new Error(spaceRefusalMessages.notSignedIn);
    }
    if (match === undefined || match.access === "lost") {
      throw new Error(spaceRefusalMessages.noAccess);
    }
    if (await lease.isLockedFor(accountId, spaceId)) throw new Error(spaceRefusalMessages.locked);
    if (match.access === "held") throw new Error(spaceRefusalMessages.held);
    if (match.refusal !== null) throw new Error(spaceRefusalMessages.refusedEdits);
    if (!allowed.includes(match.role)) {
      throw new Error(spaceRefusalMessages.noPermission);
    }
    return match;
  }

  /** Resolves a signed-in Account that can read `spaceId` (preferring live over held over lost), or throws. */
  async function requireSpaceAccess(spaceId: string): Promise<string> {
    let fallbackHeld: string | undefined;
    let fallbackLost: string | undefined;
    for (const accountId of followed.values()) {
      const hold = await store.spaces.getForAccount(accountId, spaceId);
      if (!isActiveAccountId(accountId) || hold === undefined) continue;
      if (hold.access === "live") {
        if (await lease.isLockedFor(accountId, spaceId)) throw new Error(spaceRefusalMessages.locked);
        return accountId;
      }
      if (hold.access === "held") fallbackHeld ??= accountId;
      else fallbackLost ??= accountId;
    }
    const chosen = fallbackHeld ?? fallbackLost;
    if (chosen === undefined) throw new Error(spaceRefusalMessages.noAccess);
    if (await lease.isLockedFor(chosen, spaceId)) throw new Error(spaceRefusalMessages.locked);
    return chosen;
  }

  function requireSignedIn(accountId: string): void {
    if (!isActiveAccountId(accountId)) throw new Error(spaceRefusalMessages.notSignedIn);
  }

  /** Resolves the signed-in Account `accountId` and its hold on the Space, or throws. */
  async function requireHold(accountId: string, spaceId: string): Promise<AccountSpaceSummary> {
    requireSignedIn(accountId);
    const hold = await store.spaces.getForAccount(accountId, spaceId);
    requireSignedIn(accountId);
    if (hold === undefined) throw new Error(spaceRefusalMessages.noAccess);
    return hold;
  }

  /** Single rule for whether `hold` may write or resolve comments on `note`; returns a refusal message or undefined. */
  function commentRefusal(hold: AccountSpaceSummary, note: { erased: boolean; unfiledBy: string | null } | undefined) {
    if (hold.access === "lost") return spaceRefusalMessages.noAccess;
    if (hold.access === "held") return spaceRefusalMessages.held;
    if (note === undefined || note.erased) return missingPageMessage;
    if (hold.refusal !== null && note.unfiledBy !== null) return spaceRefusalMessages.refusedEdits;
    return undefined;
  }

  /**
   * Resolves the signed-in Account's User and its live hold on a Space whose Page `noteId` exists, for a comment any
   * Member may write, or throws. Refused Page edits (`read-only`) still allow commenting on filed Pages, but never on
   * a Page whose local creation was refused.
   */
  async function requireCommentable(
    accountId: string,
    spaceId: string,
    noteId: string,
  ): Promise<{ hold: AccountSpaceSummary; userId: string }> {
    const hold = await requireHold(accountId, spaceId);
    if (hold.access === "lost") throw new Error(spaceRefusalMessages.noAccess);
    if (await lease.isLockedFor(accountId, spaceId)) throw new Error(spaceRefusalMessages.locked);
    requireSignedIn(accountId);
    const [account, note] = await Promise.all([store.accounts.get(accountId), store.notes.get(spaceId, noteId)]);
    requireSignedIn(accountId);
    if (account === undefined) throw new Error(spaceRefusalMessages.notSignedIn);
    const refusal = commentRefusal(hold, note);
    if (refusal !== undefined) throw new Error(refusal);
    return { hold, userId: account.userId };
  }

  /** The Page's thread `threadId`, or throws when this Device holds none. */
  async function requireThread(spaceId: string, noteId: string, threadId: string): Promise<StoredCommentThread> {
    const thread = isUuid(threadId)
      ? (await store.comments.listThreads(spaceId, noteId)).find((candidate) => candidate.id === threadId)
      : undefined;
    if (thread === undefined) throw new Error("That comment thread no longer exists.");
    return thread;
  }

  /** `thread` as `userId` in `role` sees it, or as nobody who may act when the Account may not comment. */
  function withRights(
    thread: StoredCommentThread,
    actor: { userId: string; role: SpaceRole } | undefined,
  ): CommentThreadSummary {
    return {
      ...thread,
      canResolve: actor !== undefined && canResolveCommentThread(actor.userId, actor.role, thread.creator.userId),
      replies: thread.replies.map(({ id, author, body, createdAt, editedAt, pending }) => ({
        id,
        author,
        body,
        createdAt,
        editedAt,
        pending,
        mine: actor !== undefined && canChangeComment(actor.userId, author.userId),
      })),
    };
  }

  /** Throws unless the Account may comment on the Page and wrote `commentId`, which is still in `threadId`. */
  async function requireOwnComment(
    accountId: string,
    spaceId: string,
    noteId: string,
    threadId: string,
    commentId: string,
  ): Promise<{ thread: StoredCommentThread; comment: StoredCommentThread["replies"][number] }> {
    const { userId } = await requireCommentable(accountId, spaceId, noteId);
    const thread = await requireThread(spaceId, noteId, threadId);
    requireSignedIn(accountId);
    const comment = thread.replies.find((reply) => reply.id === commentId);
    if (comment === undefined) throw new Error("That comment no longer exists.");
    if (!canChangeComment(userId, comment.author.userId)) throw new Error(spaceRefusalMessages.noPermission);
    return { thread, comment };
  }

  /** Resolves once the signed-in Account may read the Space's Pages on this Device, or throws. */
  async function requireReadableHold(accountId: string, spaceId: string): Promise<void> {
    await requireHold(accountId, spaceId);
    if (await lease.isLockedFor(accountId, spaceId)) throw new Error(spaceRefusalMessages.locked);
    requireSignedIn(accountId);
  }

  /** The Page's title, Blocks, and properties as this Device holds them, or throws when it is gone. */
  async function currentSnapshot(spaceId: string, noteId: string): Promise<VersionSnapshot> {
    const note = await store.notes.get(spaceId, noteId);
    if (note === undefined || note.erased) throw new Error(missingPageMessage);
    const doc = new NoteDoc(note.state);
    try {
      return doc.snapshot;
    } finally {
      doc.destroy();
    }
  }

  /**
   * Saves the Page as a Version by the Account's User, or answers null when the Account reads, the Page is too large
   * for a Version, or its newest Version already holds it.
   */
  async function saveVersion(accountId: string, spaceId: string, noteId: string): Promise<StoredVersion | null> {
    const hold = await requireHold(accountId, spaceId);
    if (hold.role === "reader") return null;
    await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
    const payload = encodeVersionPayload(await currentSnapshot(spaceId, noteId));
    if (payload === undefined) return null;
    const saved = await store.versions.recordLocal(accountId, spaceId, noteId, now(), payload);
    requireSignedIn(accountId);
    if (saved === null) return null;
    emitEvent({ kind: "versions-changed", spaceId, noteId });
    sync.notifyLocalEdit(accountId, spaceId);
    return saved;
  }

  // Keeps recent pre-restore recovery snapshots in memory so Undo still works if thinning drops the stored Version.
  const recoverySnapshots = new Map<string, { spaceId: string; noteId: string; snapshot: VersionSnapshot }>();
  const maxRecoverySnapshots = 20;

  // A timed save that fails stays armed in the scheduler so closing the Page or quitting retries it.
  const versionSchedule = createVersionScheduler(async ({ accountId, spaceId, noteId }) => {
    await saveVersion(accountId, spaceId, noteId);
  });

  /** Merges a local edit into the Page and queues it for sync, telling the App what else it changed. */
  async function saveLocalUpdate(accountId: string, spaceId: string, noteId: string, update: Uint8Array) {
    const saved = await store.notes.saveLocalUpdate(accountId, spaceId, noteId, update);
    sync.notifyLocalEdit(accountId, spaceId);
    if (saved.attachmentsAdded) sync.notifyAttachmentAdded(accountId, spaceId);
    if (saved.titleChanged || saved.restored || saved.linksChanged) {
      emitEvent({ kind: "space-changed", spaceId });
    }
    if (saved.restored) {
      emitEvent({ kind: "catalog-changed" });
    }
  }

  /** Queues the Account's comment event on the Page and sends it soon. */
  async function writeComment(accountId: string, spaceId: string, noteId: string, payload: CommentEventPayload) {
    requireSignedIn(accountId);
    await store.comments.recordLocal(accountId, spaceId, noteId, encodeCommentPayload(payload));
    requireSignedIn(accountId);
    emitEvent({ kind: "comments-changed", spaceId, noteId });
    sync.notifyLocalEdit(accountId, spaceId);
  }

  async function toSpaceSummary(row: AccountSpaceSummary): Promise<SpaceSummary> {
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
      shared: row.memberCount > 1,
      locked: await lease.isLockedFor(row.accountId, row.id),
      held: row.access === "held",
      refusal: row.refusal,
      hasRefusedEdits: row.refusal !== null || row.refusedNoteCount > 0 || row.hasRevertedSpaceChanges,
    };
  }

  async function removeSpaceFiles(spaceId: string): Promise<void> {
    await onSpaceRemoved?.(spaceId);
    await files.removeSpace(spaceId);
  }

  /** Runs after the SQLite change commits, so a crash leaves only files for the startup sweep, never rows. */
  async function deleteDroppedFiles(dropped: DroppedFiles): Promise<void> {
    for (const spaceId of dropped.spaceIds) await removeSpaceFiles(spaceId);
    for (const file of dropped.attachments) await files.remove(file.spaceId, file.id);
  }

  const attachments: ClientAttachments = {
    async add(accountId, spaceId, noteId, file) {
      await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
      if (!attachmentFits(file)) throw new RangeError("An attachment can be at most 50 MB.");
      const note = await store.notes.get(spaceId, noteId);
      if (note === undefined || note.erased) throw new Error(missingPageMessage);
      const id = crypto.randomUUID();
      await files.write(spaceId, id, file.data);
      try {
        const stored = await store.attachments.recordLocal({
          accountId,
          spaceId,
          id,
          name: file.name,
          mime: file.mime,
          size: file.data.length,
        });
        return toAttachmentSummary(stored);
      } catch (error) {
        await files.remove(spaceId, id);
        throw error;
      }
    },

    async get(spaceId, attachmentId) {
      await requireSpaceAccess(spaceId);
      const stored = await store.attachments.get(spaceId, attachmentId);
      return stored === undefined ? undefined : toAttachmentSummary(stored);
    },

    async read(spaceId, attachmentId) {
      const accountId = await requireSpaceAccess(spaceId);
      const downloaded = await sync.downloadAttachment(accountId, spaceId, attachmentId);
      if (!downloaded.ok) throw new Error(downloadFailure(downloaded));
      const { name, mime } = downloaded.attachment;
      const data = await files.read(spaceId, attachmentId);
      await requireSpaceAccess(spaceId);
      if (name === null || mime === null || data === undefined) {
        throw new Error("That attachment is not on this device.");
      }
      return { spaceId, id: attachmentId, name, mime, data };
    },

    async discard(spaceId, attachmentId) {
      await requireSpaceAccess(spaceId);
      if (await store.attachments.removeStaged(spaceId, attachmentId)) await files.remove(spaceId, attachmentId);
    },
  };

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

    for (const key of [...followed.keys()]) {
      if (!activeKeys.has(key)) stopFollowing(key);
    }

    for (const account of activeAccounts) {
      await ensureAccountFollowed(account);
    }
    return activeAccounts;
  }

  function stopFollowing(key: string): void {
    bumpGeneration(key);
    pendingFollows.delete(key);
    const accountId = followed.get(key);
    if (accountId !== undefined) {
      sync.stop(accountId);
      lease.forget(accountId);
      followed.delete(key);
    }
  }

  const bridge: WorkspaceBridge = {
    spaces: {
      async catalog(): Promise<AccountCatalog[]> {
        const activeAccounts = await syncAccounts();
        const result: AccountCatalog[] = [];
        for (const account of activeAccounts) {
          const key = accountKey(account.serverAddress, account.username);
          const accountId = followed.get(key);
          if (accountId === undefined) continue;
          const spaces = await store.spaces.listForAccount(accountId);
          if (followed.get(key) !== accountId) continue;
          const summaries: SpaceSummary[] = [];
          for (const space of spaces) summaries.push(await toSpaceSummary(space));
          result.push({ accountId, account, connection: sync.connectionState(accountId), spaces: summaries });
        }
        return result;
      },

      async create(accountId: string, name: string, look?: Partial<SpaceLook>): Promise<SpaceSummary> {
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
        const hold = await store.spaces.getForAccount(accountId, created.id);
        if (hold === undefined) throw new Error(spaceRefusalMessages.noAccess);
        return toSpaceSummary(hold);
      },

      async updateLook(accountId: string, spaceId: string, change: SpaceLookChange): Promise<void> {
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

      async load(spaceId: string): Promise<SpaceContents> {
        await requireSpaceAccess(spaceId);
        const [folders, notes] = await Promise.all([store.folders.list(spaceId), store.notes.list(spaceId)]);
        await requireSpaceAccess(spaceId);
        return {
          spaceId,
          folders: folders.map(toFolderSummary),
          notes: notes.map(toNoteSummary),
        };
      },

      async members(spaceId: string): Promise<SpaceMember[]> {
        await requireSpaceAccess(spaceId);
        return store.members.list(spaceId);
      },

      async people(accountId: string): Promise<ShareablePerson[]> {
        requireSignedIn(accountId);
        return sync.listPeople(accountId);
      },

      async updateMembers(
        accountId: string,
        spaceId: string,
        changes: readonly MemberChange[],
      ): Promise<MemberUpdateResult> {
        await requireSpaceRole(accountId, spaceId, ["owner"]);
        const result = await sync.updateMembers(accountId, spaceId, changes);
        emitEvent({ kind: "catalog-changed" });
        emitEvent({ kind: "space-changed", spaceId });
        return result;
      },

      async handOver(accountId: string, spaceId: string, toUsername: string): Promise<void> {
        await requireSpaceRole(accountId, spaceId, ["owner"]);
        await sync.handOverSpace(accountId, spaceId, toUsername);
        emitEvent({ kind: "catalog-changed" });
      },

      async leave(accountId: string, spaceId: string): Promise<void> {
        const hold = await requireHold(accountId, spaceId);
        if (await lease.isLockedFor(accountId, spaceId)) throw new Error(spaceRefusalMessages.locked);
        if (hold.role === "owner") throw new Error("Hand this space to another member before leaving it.");
        await sync.leaveSpace(accountId, spaceId);
        emitEvent({ kind: "catalog-changed" });
      },

      async remove(accountId: string, spaceId: string): Promise<void> {
        const hold = await requireHold(accountId, spaceId);
        if (await lease.isLockedFor(accountId, spaceId)) throw new Error(spaceRefusalMessages.locked);
        if (hold.role !== "owner") throw new Error("Only the space's owner can delete it.");
        await sync.deleteSpace(accountId, spaceId);
        emitEvent({ kind: "catalog-changed" });
      },

      async unlockOffline(accountId: string, password: string): Promise<boolean> {
        requireSignedIn(accountId);
        const unlocked = await lease.unlock(accountId, password);
        if (unlocked) emitEvent({ kind: "catalog-changed" });
        return unlocked;
      },

      async refusedEdits(accountId: string, spaceId: string): Promise<RefusedEdits> {
        await requireHold(accountId, spaceId);
        if (await lease.isLockedFor(accountId, spaceId)) throw new Error(spaceRefusalMessages.locked);
        return store.refusedEdits.list(accountId, spaceId);
      },

      async dropRefusedEdits(accountId: string, spaceId: string, noteId?: string): Promise<void> {
        await requireHold(accountId, spaceId);
        if (await lease.isLockedFor(accountId, spaceId)) throw new Error(spaceRefusalMessages.locked);
        await sync.dropRefusedEdits(accountId, spaceId, noteId);
        emitEvent({ kind: "catalog-changed" });
        emitEvent({ kind: "space-changed", spaceId });
      },
    },

    notes: {
      async create(
        accountId: string,
        spaceId: string,
        parentId: string | null,
        title?: string,
        kind?: NoteKind,
      ): Promise<NoteSummary> {
        await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
        const created = await store.notes.create(accountId, spaceId, {
          parentId,
          ...(title !== undefined ? { title } : {}),
          ...(kind !== undefined ? { kind } : {}),
        });
        sync.notifyLocalEdit(accountId, spaceId);
        emitEvent({ kind: "space-changed", spaceId });
        emitEvent({ kind: "catalog-changed" });
        return toNoteSummary(created);
      },

      async load(spaceId: string, noteId: string): Promise<NoteSnapshot | undefined> {
        await requireSpaceAccess(spaceId);
        const note = await store.notes.get(spaceId, noteId);
        await requireSpaceAccess(spaceId);
        if (note === undefined || note.erased) return undefined;
        return { spaceId, id: note.id, title: note.title, state: note.state, updatedAt: note.updatedAt };
      },

      async saveUpdate(accountId: string, spaceId: string, noteId: string, update: Uint8Array): Promise<void> {
        await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
        if (update.length === 0) throw new RangeError("A page update cannot be empty.");
        await saveLocalUpdate(accountId, spaceId, noteId, update);
        versionSchedule.edited({ accountId, spaceId, noteId });
      },
    },

    tree: {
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

      async move(accountId: string, spaceId: string, item: TreeItem, parentId: string | null): Promise<void> {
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

      async setIcon(accountId: string, spaceId: string, item: TreeItem, icon: string | null): Promise<void> {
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
    },

    trash: {
      async add(accountId: string, spaceId: string, item: TreeItem): Promise<void> {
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

      async list(spaceId: string): Promise<TrashItem[]> {
        await requireSpaceAccess(spaceId);
        const items = await store.notes.listTrash(spaceId);
        await requireSpaceAccess(spaceId);
        return items;
      },

      async restore(accountId: string, spaceId: string, item: TreeItem): Promise<void> {
        await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
        const changed =
          item.kind === "folder"
            ? await store.folders.restore(accountId, spaceId, item.id)
            : await store.notes.restore(accountId, spaceId, item.id);
        if (changed) {
          sync.notifyLocalEdit(accountId, spaceId);
          emitEvent({ kind: "space-changed", spaceId });
          emitEvent({ kind: "catalog-changed" });
        }
      },

      async erase(accountId: string, spaceId: string, item: TreeItem): Promise<void> {
        await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
        const result = await sync.eraseFromTrash(accountId, spaceId, { type: "erase", item });
        if (!result.ok) throw new Error(result.message);
        emitEvent({ kind: "space-changed", spaceId });
        emitEvent({ kind: "catalog-changed" });
      },

      async empty(accountId: string, spaceId: string): Promise<void> {
        await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
        const result = await sync.eraseFromTrash(accountId, spaceId, { type: "emptyTrash" });
        if (!result.ok) throw new Error(result.message);
        emitEvent({ kind: "space-changed", spaceId });
        emitEvent({ kind: "catalog-changed" });
      },
    },

    index: {
      async search(
        spaceId: string,
        query: string,
        limit = defaultSearchLimit,
        folderId?: string,
      ): Promise<SearchResult[]> {
        await requireSpaceAccess(spaceId);
        const wanted = Number.isFinite(limit) ? Math.trunc(limit) : defaultSearchLimit;
        const results = await store.search.query(
          spaceId,
          query,
          Math.min(Math.max(wanted, 1), maxSearchLimit),
          folderId,
        );
        await requireSpaceAccess(spaceId);
        return results;
      },

      async recentPages(limit = defaultRecentLimit, filter: RecentPageFilter = "all"): Promise<RecentPage[]> {
        await syncAccounts();
        const wanted = Number.isFinite(limit) ? Math.trunc(limit) : defaultRecentLimit;
        const bounded = Math.min(Math.max(wanted, 1), maxRecentLimit);
        const accountIds = [...followed.values()];
        const spaceHolders = new Map<string, string>();
        for (const accountId of accountIds) {
          for (const space of await store.spaces.listForAccount(accountId)) {
            if (space.access !== "lost" && !spaceHolders.has(space.id)) spaceHolders.set(space.id, accountId);
          }
        }
        const lockedSpaces: string[] = [];
        for (const [spaceId, accountId] of spaceHolders) {
          if (await lease.isLockedFor(accountId, spaceId)) lockedSpaces.push(spaceId);
        }
        const pages = await store.notes.recentAcrossSpaces(accountIds, bounded, filter, lockedSpaces);
        const activeAccountIds = new Set(followed.values());
        return pages.filter((page) => activeAccountIds.has(page.accountId));
      },

      async tasks(spaceId: string): Promise<SpaceTask[]> {
        await requireSpaceAccess(spaceId);
        const tasks = await store.notes.tasks(spaceId);
        await requireSpaceAccess(spaceId);
        return tasks;
      },

      async linkedFrom(spaceId: string, noteId: string): Promise<NoteSummary[]> {
        await requireSpaceAccess(spaceId);
        const notes = await store.notes.linkedFrom(spaceId, noteId);
        await requireSpaceAccess(spaceId);
        return notes.map(toNoteSummary);
      },

      async propertyKeys(spaceId: string): Promise<PropertyKeySuggestion[]> {
        await requireSpaceAccess(spaceId);
        const keys = await store.notes.propertyKeys(spaceId);
        await requireSpaceAccess(spaceId);
        return keys;
      },

      async tags(spaceId: string, excludeNoteId?: string): Promise<string[]> {
        await requireSpaceAccess(spaceId);
        const tags = await store.notes.tags(spaceId, excludeNoteId);
        await requireSpaceAccess(spaceId);
        return tags;
      },

      async queryBase(spaceId: string, source: string, options?: BaseQueryRequestOptions): Promise<BaseQueryResponse> {
        await requireSpaceAccess(spaceId);
        const parsed = parseBase(source);
        if (!parsed.ok) return { ok: false, errors: parsed.errors };
        const records = await store.bases.loadRecords(spaceId);
        await requireSpaceAccess(spaceId);
        return formatBaseQueryResponse(parsed.definition, records, options);
      },
    },

    comments: {
      async list(accountId: string, spaceId: string, noteId: string): Promise<CommentThreadSummary[]> {
        const hold = await requireHold(accountId, spaceId);
        if (await lease.isLockedFor(accountId, spaceId)) throw new Error(spaceRefusalMessages.locked);
        requireSignedIn(accountId);
        const [account, note, threads] = await Promise.all([
          store.accounts.get(accountId),
          store.notes.get(spaceId, noteId),
          store.comments.listThreads(spaceId, noteId),
        ]);
        requireSignedIn(accountId);
        const commentable = commentRefusal(hold, note) === undefined;
        const actor = commentable && account !== undefined ? { userId: account.userId, role: hold.role } : undefined;
        return threads.map((thread) => withRights(thread, actor));
      },

      async create(accountId, spaceId, noteId, anchor, body): Promise<CommentThreadSummary> {
        const { hold, userId } = await requireCommentable(accountId, spaceId, noteId);
        if (!isCommentAnchor(anchor)) throw new RangeError("That comment no longer points at text in the page.");
        const threadId = crypto.randomUUID();
        await writeComment(accountId, spaceId, noteId, { op: "create", threadId, anchor, body: commentBody(body) });
        const thread = await requireThread(spaceId, noteId, threadId);
        requireSignedIn(accountId);
        return withRights(thread, { userId, role: hold.role });
      },

      async reply(accountId, spaceId, noteId, threadId, body): Promise<void> {
        await requireCommentable(accountId, spaceId, noteId);
        await requireThread(spaceId, noteId, threadId);
        await writeComment(accountId, spaceId, noteId, { op: "reply", threadId, body: commentBody(body) });
      },

      async setStatus(accountId, spaceId, noteId, threadId, status): Promise<void> {
        const { hold, userId } = await requireCommentable(accountId, spaceId, noteId);
        if (!isCommentStatus(status)) throw new RangeError(`Unknown comment status: ${String(status)}`);
        const thread = await requireThread(spaceId, noteId, threadId);
        requireSignedIn(accountId);
        if (!canResolveCommentThread(userId, hold.role, thread.creator.userId)) {
          throw new Error(spaceRefusalMessages.noPermission);
        }
        if (thread.status === status) return;
        await writeComment(accountId, spaceId, noteId, { op: status === "resolved" ? "resolve" : "reopen", threadId });
      },

      async edit(accountId, spaceId, noteId, threadId, commentId, body): Promise<void> {
        const { thread } = await requireOwnComment(accountId, spaceId, noteId, threadId, commentId);
        const isOpening = commentId === threadId;
        await writeComment(accountId, spaceId, noteId, {
          op: "edit",
          threadId,
          commentId,
          body: commentBody(body),
          ...(isOpening ? { anchor: thread.anchor } : {}),
        });
      },

      async delete(accountId, spaceId, noteId, threadId, commentId): Promise<void> {
        await requireOwnComment(accountId, spaceId, noteId, threadId, commentId);
        await writeComment(accountId, spaceId, noteId, { op: "delete", threadId, commentId });
      },
    },

    versions: {
      async list(accountId, spaceId, noteId) {
        await requireReadableHold(accountId, spaceId);
        const versions = await store.versions.list(spaceId, noteId);
        requireSignedIn(accountId);
        return versions.map(toVersionSummary);
      },

      async read(accountId, spaceId, noteId, versionId) {
        await requireReadableHold(accountId, spaceId);
        const version = await store.versions.get(spaceId, noteId, versionId);
        if (version === undefined) return null;
        const current = await currentSnapshot(spaceId, noteId);
        requireSignedIn(accountId);
        return {
          ...toVersionSummary(version),
          snapshot: version.snapshot,
          diff: diffVersionSnapshot(version.snapshot, current),
        };
      },

      async save(accountId, spaceId, noteId) {
        const ref = { accountId, spaceId, noteId };
        const wasArmed = versionSchedule.disarm(ref);
        try {
          const saved = await saveVersion(accountId, spaceId, noteId);
          return saved === null ? null : toVersionSummary(saved);
        } catch (error) {
          if (wasArmed) versionSchedule.edited(ref);
          throw error;
        }
      },

      flush: (accountId, spaceId, noteId) => versionSchedule.flushNote({ accountId, spaceId, noteId }),

      async restore(accountId, spaceId, noteId, versionId) {
        await requireSpaceRole(accountId, spaceId, ["owner", "editor"]);
        const stored = await store.versions.get(spaceId, noteId, versionId);
        const recovery = recoverySnapshots.get(versionId);
        const targetSnapshot =
          stored?.snapshot ??
          (recovery !== undefined && recovery.spaceId === spaceId && recovery.noteId === noteId
            ? recovery.snapshot
            : undefined);
        if (targetSnapshot === undefined) throw new Error("That version no longer exists.");
        const result = await store.notes.restoreSnapshot(accountId, spaceId, noteId, targetSnapshot, now());
        requireSignedIn(accountId);
        versionSchedule.disarm({ accountId, spaceId, noteId });
        recoverySnapshots.delete(result.backupId);
        recoverySnapshots.set(result.backupId, { spaceId, noteId, snapshot: result.backupSnapshot });
        if (recoverySnapshots.size > maxRecoverySnapshots) {
          const oldest = recoverySnapshots.keys().next().value;
          if (oldest !== undefined) recoverySnapshots.delete(oldest);
        }
        if (result.savedBackup) {
          emitEvent({ kind: "versions-changed", spaceId, noteId });
          sync.notifyLocalEdit(accountId, spaceId);
        }
        if (result.update === null || result.saved === null) return result.backupId;
        sync.notifyLocalEdit(accountId, spaceId);
        if (result.saved.attachmentsAdded) sync.notifyAttachmentAdded(accountId, spaceId);
        if (result.saved.titleChanged || result.saved.restored || result.saved.linksChanged) {
          emitEvent({ kind: "space-changed", spaceId });
        }
        if (result.saved.restored) {
          emitEvent({ kind: "catalog-changed" });
        }
        emitEvent({ kind: "note-updated", spaceId, noteId, update: result.update, restored: true });
        return result.backupId;
      },
    },
  };

  return {
    bridge,
    attachments,

    async forgetSpace(accountId, spaceId) {
      await deleteDroppedFiles(await store.spaces.detachAccount(accountId, spaceId));
      emitEvent({ kind: "catalog-changed" });
    },

    async forgetAccount(accountId) {
      for (const [key, id] of [...followed]) {
        if (id === accountId) stopFollowing(key);
      }
      lease.forget(accountId);
      await deleteDroppedFiles(await store.accounts.remove(accountId));
      emitEvent({ kind: "catalog-changed" });
    },

    async sweepAbandoned() {
      await deleteDroppedFiles({ spaceIds: [], attachments: await store.attachments.removeAllStaged() });
      const known = new Set(await store.spaces.listIds());
      for (const spaceId of await files.listSpaces()) {
        if (!known.has(spaceId)) await removeSpaceFiles(spaceId);
      }
    },

    stopAccount: (origin, username) => stopFollowing(accountKey(origin, username)),
    async close() {
      await versionSchedule.flushAll();
      closed = true;
      for (const key of followed.keys()) {
        bumpGeneration(key);
      }
      sync.stopAll();
      pendingFollows.clear();
      followed.clear();
    },
  };
}

const missingPageMessage = "That page no longer exists.";

/** A comment's text as stored, or throws a RangeError the App can show. */
function commentBody(body: string): string {
  const normalized = normalizeCommentBody(body);
  if (normalized === undefined) {
    throw new RangeError(`A comment needs some text, at most ${maxCommentBodyLength.toLocaleString("en")} characters.`);
  }
  return normalized;
}

function toAttachmentSummary(row: StoredAttachment): AttachmentSummary {
  return { spaceId: row.spaceId, id: row.id, name: row.name, mime: row.mime, size: row.size, state: row.state };
}

function downloadFailure(result: Exclude<DownloadResult, { ok: true }>): string {
  if (result.rejected !== undefined) return "That attachment failed verification, so it was not saved.";
  if (result.refusal === "not-a-member") return spaceRefusalMessages.noAccess;
  if (result.status === 404) return "That attachment is not on the Server.";
  return "Couldn't download that attachment. Check your connection and try again.";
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

function toVersionSummary({ id, savedAt, author, pending, title }: StoredVersionSummary): VersionSummary {
  return { id, savedAt, author, pending, title };
}

function toNoteSummary(row: StoredNoteSummary): NoteSummary {
  return {
    id: row.id,
    spaceId: row.spaceId,
    ...(row.kind === "base" ? { kind: "base" as const } : {}),
    parentId: row.parentId,
    title: row.title,
    icon: row.icon,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function formatBaseQueryResponse(
  definition: BaseDefinition,
  records: readonly BaseRecord[],
  options?: BaseQueryRequestOptions,
): BaseQueryResponse {
  const host =
    options?.hostNoteId !== undefined ? records.find((record) => record.id === options.hostNoteId) : undefined;
  const evaluated = evaluateBase(definition, records, {
    ...(options?.viewName !== undefined ? { viewName: options.viewName } : {}),
    ...(host !== undefined ? { host } : {}),
  });

  const recordNameById = new Map<string, string>();
  const recordIdByName = new Map<string, string>();
  for (const record of records) {
    recordNameById.set(record.id, record.name);
    const lower = record.name.toLowerCase();
    if (!recordIdByName.has(lower)) recordIdByName.set(lower, record.id);
  }

  const columns: BaseColumnSpec[] = evaluated.columns.map((id) => ({
    id,
    label: columnLabel(definition, id),
    editableKey: editablePropertyKey(id),
  }));

  const serializeRow = (row: BaseRow): BaseResultRow => {
    const cells: Record<string, BaseCellValue> = {};
    for (const col of evaluated.columns) {
      const err = row.errors[col];
      if (err !== undefined) {
        cells[col] = { kind: "error", message: err };
      } else {
        cells[col] = serializeBaseValue(row.values[col] ?? null, recordNameById, recordIdByName);
      }
    }
    const propertyTypes: Record<string, PropertyType> = {};
    for (const [key, prop] of Object.entries(row.record.properties)) {
      propertyTypes[key] = prop.type;
    }
    return {
      noteId: row.record.id,
      name: row.record.name,
      folder: row.record.folder,
      cells,
      propertyTypes,
    };
  };

  const rows = evaluated.rows.map(serializeRow);
  const groups = evaluated.groups?.map((group) => ({
    label: group.label,
    rows: group.rows.map(serializeRow),
  }));

  return {
    ok: true,
    views: definition.views.map((view) => ({ name: view.name, type: view.type })),
    activeView: { name: evaluated.view.name, type: evaluated.view.type },
    columns,
    rows,
    ...(groups !== undefined ? { groups } : {}),
    totalMatched: evaluated.totalMatched,
  };
}

function columnLabel(definition: BaseDefinition, id: string): string {
  const custom = definition.properties[id]?.displayName;
  if (custom !== undefined && custom.trim() !== "") return custom;
  if (id === "file.name") return "Page";
  if (id === "file.folder") return "Folder";
  if (id === "file.tags") return "Tags";
  if (id === "file.ctime") return "Created";
  if (id === "file.mtime") return "Updated";
  if (id.startsWith("note.")) return id.slice("note.".length);
  if (id.startsWith("formula.")) return id.slice("formula.".length);
  if (id.startsWith("file.")) return id.slice("file.".length);
  return id;
}

function editablePropertyKey(columnId: string): string | null {
  if (columnId.startsWith("file.") || columnId.startsWith("formula.") || columnId.startsWith("this.")) return null;
  return columnId.startsWith("note.") ? columnId.slice("note.".length) : columnId;
}

function serializeBaseValue(
  value: BaseValue,
  recordNameById: ReadonlyMap<string, string>,
  recordIdByName: ReadonlyMap<string, string>,
): BaseCellValue {
  if (value === null) return { kind: "empty" };
  if (typeof value === "boolean") return { kind: "boolean", value };
  if (typeof value === "number") return { kind: "number", value };
  if (typeof value === "string") return { kind: "string", value };
  if (Array.isArray(value)) {
    return {
      kind: "list",
      items: value.map((item) => {
        if (typeof item === "object" && item !== null && "kind" in item && item.kind === "link") {
          return item.label ?? recordNameById.get(item.target) ?? item.target;
        }
        return valueToString(item);
      }),
    };
  }
  if (typeof value === "object" && "kind" in value) {
    if (value.kind === "date") {
      const display = valueToString(value);
      return { kind: "date", iso: display.slice(0, 10), display };
    }
    if (value.kind === "link") {
      const resolvedId = recordNameById.has(value.target)
        ? value.target
        : (recordIdByName.get(value.target.toLowerCase()) ?? null);
      const label =
        value.label ?? (resolvedId !== null ? (recordNameById.get(resolvedId) ?? value.target) : value.target);
      return { kind: "link", target: value.target, label, noteId: resolvedId };
    }
    if (value.kind === "file") {
      return { kind: "link", target: value.record.id, label: value.record.name, noteId: value.record.id };
    }
    return { kind: "string", value: valueToString(value) };
  }
  return { kind: "empty" };
}

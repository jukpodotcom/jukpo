// Shared decomposed sync engine coordinating /events, debounced outbox pushing, paginated pulling, checkpoints,
// bootstrap, permanent erasure, membership changes and losses, refused edits, and the separate Attachment file lane.
import type { RefusalCode, SpaceEvent, SpacesAnswer } from "@jukpo/core";
import { emptyNoteState, hasUnappliedDependencies, mergeDocumentUpdates, NoteDoc } from "@jukpo/core/note-doc";
import { nameDocument, recordToWire, sealRecord, treeDocument } from "@jukpo/core/record";
import { emptyNameAndLook } from "@jukpo/core/space-name";
import { emptyTreeState } from "@jukpo/core/space-tree";
import type { ConnectionState, MemberChange, MemberUpdateResult, ShareablePerson } from "../../bridge";
import type { AttachmentStore, HttpClient } from "../ports";
import { createServerMetadata, type ServerMetadata } from "../server-metadata";
import type {
  AttachmentFile,
  DroppedFiles,
  ErasedNoteFallback,
  LocalSpaceRole,
  SpaceAccess,
  Store,
  TrashErasure,
} from "../store";
import { bootstrapPersonalSpace, uploadLocalSpace } from "./bootstrap";
import { createEventsFollower, type EventsFollower } from "./events-follower";
import { createFileLane, type DownloadResult } from "./file-lane";
import { createSyncHttp } from "./http";
import { loadSpaceKeys, syncStoredRoster, type SyncAccountContext } from "./keys";
import {
  handOverSpace,
  pinnedKeysOf,
  planAutoRekey,
  syncPeople,
  updateMembers,
  writeAndPostMembership,
} from "./membership";
import { pullSpace, type PullOptions, type PullResult, type PullSpaceFn } from "./puller";
import { createOutboxPusher, type PushResult } from "./pusher";

export type EraseResult =
  | { ok: true; erasedNotes: string[]; removedFiles: AttachmentFile[] }
  | { ok: false; reason: "offline" | "revived" | "refused"; message: string };

export type SyncEngineOptions = {
  store: Store;
  attachments: AttachmentStore;
  fetch: HttpClient;
  now?: () => number;
  onSpaceUpdated?: (accountId: string, spaceId: string) => void;
  onNoteUpdated?: (accountId: string, spaceId: string, noteId: string, update: Uint8Array) => void;
  /** Called when a Page's comment threads may have changed, from a pull or a sent comment the Server filed. */
  onCommentsUpdated?: (accountId: string, spaceId: string, noteId: string) => void;
  /** Called when a Page's Versions may have changed, from a pull or a sent Version the Server filed. */
  onVersionsUpdated?: (accountId: string, spaceId: string, noteId: string) => void;
  onConnectionChange?: (accountId: string, state: ConnectionState) => void;
  /** Shared coordinator for Server name, Display name, and role across sync and admin calls. */
  metadata?: ServerMetadata;
  onError?: (accountId: string, error: unknown) => void;
  /** Called before a Space no Account holds any more has its Attachment files deleted. */
  onSpaceRemoved?: (spaceId: string) => Promise<void> | void;
};

/**
 * Membership changes and refused edits, each serialized with the Account's sync. Each throws an Error whose message
 * the App can show when the Server or the Space's state refuses it.
 */
export type SyncMembership = {
  /** The Users the Account can grant Spaces to, read from the Server (U21). */
  listPeople(accountId: string): Promise<ShareablePerson[]>;
  updateMembers(accountId: string, spaceId: string, changes: readonly MemberChange[]): Promise<MemberUpdateResult>;
  handOverSpace(accountId: string, spaceId: string, toUsername: string): Promise<void>;
  leaveSpace(accountId: string, spaceId: string): Promise<void>;
  deleteSpace(accountId: string, spaceId: string): Promise<void>;
  /**
   * Drops one erased Page's kept state, or every refused edit: a lost Space goes from this Device, and a demoted one
   * reverts to the Server's state while other Accounts' unsent edits apply again (N13).
   */
  dropRefusedEdits(accountId: string, spaceId: string, noteId?: string): Promise<void>;
};

export type SyncEngine = SyncMembership & {
  follow(account: SyncAccountContext): Promise<void>;
  connectionState(accountId: string): ConnectionState;
  syncNow(accountId: string): Promise<void>;
  notifyLocalEdit(accountId: string, spaceId: string): void;
  flushSpace(accountId: string, spaceId: string): Promise<PushResult>;
  /** Queues the Space's pending Attachments that a Note shows for upload, without delaying Note sync. */
  notifyAttachmentAdded(accountId: string, spaceId: string): void;
  downloadAttachment(accountId: string, spaceId: string, attachmentId: string): Promise<DownloadResult>;
  /** Permanently erases one trashed item or empties the Space's Trash after Server confirmation (N8). */
  eraseFromTrash(accountId: string, spaceId: string, edit: TrashErasure): Promise<EraseResult>;
  stop(accountId: string): void;
  stopAll(): void;
};

type FollowedAccount = {
  context: SyncAccountContext;
  follower: EventsFollower;
  queue: Promise<void>;
  stopped: boolean;
  needsInitialSync: boolean;
  connection: ConnectionState;
};

export function createSyncEngine({
  store,
  attachments,
  fetch,
  now = () => Date.now(),
  onSpaceUpdated,
  onNoteUpdated,
  onCommentsUpdated,
  onVersionsUpdated,
  onConnectionChange,
  metadata = createServerMetadata({ store }),
  onError,
  onSpaceRemoved,
}: SyncEngineOptions): SyncEngine {
  const http = createSyncHttp(fetch);
  /** Serializes Space-copy pulls and reverts across Accounts on this Device; always acquired after account queues. */
  const spaceLocks = new Map<string, Promise<void>>();
  const withSpaceLock = <T>(spaceId: string, work: () => Promise<T>): Promise<T> => {
    const prev = spaceLocks.get(spaceId) ?? Promise.resolve();
    const run = prev.then(work, work);
    const done = run.then(
      () => {
        if (spaceLocks.get(spaceId) === done) spaceLocks.delete(spaceId);
      },
      () => {
        if (spaceLocks.get(spaceId) === done) spaceLocks.delete(spaceId);
      },
    );
    spaceLocks.set(spaceId, done);
    return run;
  };
  const pullSpaceLocked: PullSpaceFn = async (account, spaceId, options = {}) => {
    const { result, resolvedRevert } = await withSpaceLock(spaceId, () =>
      pullWithPendingRevert(account, spaceId, options),
    );
    if (resolvedRevert) {
      await schedulePendingPushers(spaceId);
      await notifyOtherHolders(spaceId, account.accountId);
    }
    return result;
  };
  const removeAttachmentFiles = async (files: readonly AttachmentFile[]): Promise<void> => {
    for (const file of files) await attachments.remove(file.spaceId, file.id);
  };
  /** Runs after the SQLite change commits, so a crash leaves only files for the startup sweep, never rows. */
  const deleteDroppedFiles = async (dropped: DroppedFiles): Promise<void> => {
    for (const spaceId of dropped.spaceIds) {
      await onSpaceRemoved?.(spaceId);
      await attachments.removeSpace(spaceId);
    }
    await removeAttachmentFiles(dropped.attachments);
  };
  const laneCallbacks = {
    pullSpace: pullSpaceLocked,
    onSpaceUpdated: (accountId: string, spaceId: string) => {
      const current = accounts.get(accountId);
      if (current && !current.stopped) onSpaceUpdated?.(accountId, spaceId);
    },
    onPushed: (accountId: string, spaceId: string) => {
      void schedulePendingPushers(spaceId, accountId).catch(() => {});
    },
    onNoteUpdated: (accountId: string, spaceId: string, noteId: string, update: Uint8Array) => {
      const current = accounts.get(accountId);
      if (current && !current.stopped) onNoteUpdated?.(accountId, spaceId, noteId, update);
    },
    onCommentsUpdated: (accountId: string, spaceId: string, noteId: string) => {
      const current = accounts.get(accountId);
      if (current && !current.stopped) onCommentsUpdated?.(accountId, spaceId, noteId);
    },
    onVersionsUpdated: (accountId: string, spaceId: string, noteId: string) => {
      const current = accounts.get(accountId);
      if (current && !current.stopped) onVersionsUpdated?.(accountId, spaceId, noteId);
    },
    onAttachmentsRemoved: removeAttachmentFiles,
    onError: (accountId: string, _spaceId: string, error: unknown) => {
      const current = accounts.get(accountId);
      if (current && !current.stopped) onError?.(accountId, error);
    },
    onRefused: async (accountId: string, spaceId: string, refusal: "read-only" | "not-a-member") => {
      const current = accounts.get(accountId);
      if (current === undefined || current.stopped) return;
      if (refusal === "not-a-member") {
        // The Space list says whether the Space was lost or is held for its deleted Owner (D4, D6).
        void enqueueAccount(current, () => syncAccount(current));
        return;
      }
      // The log brings in the new role; edits made as an Editor wait for the User to export or drop them (N13).
      await pullSpaceLocked(current.context, spaceId, pullOptionsFor(current, spaceId));
      const pendingUploads = await store.attachments.listPendingUploads(accountId, spaceId);
      if ((await store.outbox.hasPendingChanges(accountId, spaceId)) || pendingUploads.length > 0) {
        await store.spaces.setRefusal(accountId, spaceId, "read-only");
      }
      laneCallbacks.onSpaceUpdated(accountId, spaceId);
    },
  };
  const pusher = createOutboxPusher(store, http, laneCallbacks);
  const fileLane = createFileLane(store, attachments, http, laneCallbacks);
  const accounts = new Map<string, FollowedAccount>();

  const setConnection = (entry: FollowedAccount, next: ConnectionState): void => {
    if (entry.stopped || entry.connection === next) return;
    entry.connection = next;
    onConnectionChange?.(entry.context.accountId, next);
  };

  const enqueueAccount = (entry: FollowedAccount, work: () => Promise<void>): Promise<void> => {
    const run = entry.queue.then(
      () => (entry.stopped ? undefined : work()),
      () => (entry.stopped ? undefined : work()),
    );
    entry.queue = run.catch((error: unknown) => {
      if (!entry.stopped) onError?.(entry.context.accountId, error);
    });
    return run;
  };

  /** Runs a User's request in turn with the Account's sync, passing its result or error back to them alone. */
  const serialize = <T>(accountId: string, work: (entry: FollowedAccount) => Promise<T>): Promise<T> => {
    const entry = accounts.get(accountId);
    if (entry === undefined || entry.stopped) return Promise.reject(new Error(offlineMessage));
    const run = entry.queue.then(
      () => work(entry),
      () => work(entry),
    );
    entry.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  /**
   * Takes the Space from the Account once the Server no longer lets it in (D6). It stays, read-only, while it holds
   * edits the Server refused, so the User can export them first (M14, N13).
   */
  async function loseSpace(accountId: string, spaceId: string): Promise<void> {
    const hold = await store.spaces.getForAccount(accountId, spaceId);
    if (hold === undefined) return;
    const pendingUploads = await store.attachments.listPendingUploads(accountId, spaceId);
    const hasRefusedEdits =
      hold.refusal !== null ||
      hold.refusedNoteCount > 0 ||
      hold.hasRevertedSpaceChanges ||
      pendingUploads.length > 0 ||
      (await store.outbox.hasPendingChanges(accountId, spaceId));
    if (hasRefusedEdits) {
      if (await store.spaces.setAccess(accountId, spaceId, "lost")) laneCallbacks.onSpaceUpdated(accountId, spaceId);
      return;
    }
    await deleteDroppedFiles(await store.spaces.detachAccount(accountId, spaceId));
    onSpaceUpdated?.(accountId, spaceId);
  }

  const pullOptionsFor = (entry: FollowedAccount, spaceId: string) => ({
    shouldStop: () => entry.stopped,
    onNoteUpdated: (noteId: string, update: Uint8Array) => {
      if (!entry.stopped) onNoteUpdated?.(entry.context.accountId, spaceId, noteId, update);
    },
    onCommentsUpdated: (noteId: string) => {
      if (!entry.stopped) onCommentsUpdated?.(entry.context.accountId, spaceId, noteId);
    },
    onVersionsUpdated: (noteId: string) => {
      if (!entry.stopped) onVersionsUpdated?.(entry.context.accountId, spaceId, noteId);
    },
    onAttachmentsRemoved: removeAttachmentFiles,
  });

  async function syncAccount(entry: FollowedAccount): Promise<void> {
    if (entry.stopped) return;
    const account = entry.context;
    const spacesTicket = metadata.beginRead(account.serverOrigin);
    const listed = await http.listSpaces(account.serverOrigin, account.token);
    if (entry.stopped || !listed.ok) return;
    entry.needsInitialSync = false;

    const { spaces, lost, deletedUntil } = listed.data;
    // Each Space list resets the Lease, a deleted User's too, so a Space held for them does not lock (D7).
    await store.accounts.updateSyncState(account.accountId, {
      serverHistory: listed.data.history,
      lastSyncedAt: now(),
      deletedUntil,
    });
    const active = deletedUntil === null;
    const peopleTicket = active ? metadata.beginRead(account.serverOrigin) : undefined;
    const people = active ? await syncPeople(store, http, account) : undefined;
    if (entry.stopped) return;
    try {
      if (people?.state === "user" && peopleTicket !== undefined) {
        await metadata.applyRead(peopleTicket, { serverName: people.serverName, users: people.users });
      } else {
        await metadata.applyRead(spacesTicket, { serverName: listed.data.serverName });
      }
    } catch (error: unknown) {
      onError?.(account.accountId, error);
    }

    const localSpaces = await store.spaces.listForAccount(account.accountId);
    if (entry.stopped) return;
    const localById = new Map(localSpaces.map((space) => [space.id, space]));
    for (const { id, reason } of lost) {
      if (entry.stopped) return;
      const local = localById.get(id);
      if (local === undefined || local.access === "lost") continue;
      if (reason !== "owner-deleted") {
        await loseSpace(account.accountId, id);
      } else if (await store.spaces.setAccess(account.accountId, id, "held")) {
        onSpaceUpdated?.(account.accountId, id);
      }
    }

    const serverSpaceIds = new Set<string>();
    for (const remote of spaces) {
      if (entry.stopped) return;
      serverSpaceIds.add(remote.id);
      if (await syncListedSpace(entry, remote, localById.get(remote.id), active)) {
        if (entry.stopped) return;
        onSpaceUpdated?.(account.accountId, remote.id);
      }
    }

    const lostIds = new Set(lost.map((space) => space.id));
    for (const localSpace of localSpaces) {
      if (entry.stopped || !active) return;
      const unsent = localSpace.accountReadTo === null && localSpace.access === "live";
      if (unsent && !serverSpaceIds.has(localSpace.id) && !lostIds.has(localSpace.id)) {
        const uploaded = await uploadLocalSpace(store, http, account, localSpace.id);
        if (entry.stopped) return;
        if (uploaded.ok) serverSpaceIds.add(localSpace.id);
      }
    }
    if (entry.stopped || !active) return;

    // M20, M21: a User with no writable Space gets a Personal Space, unless theirs is held for Undo (D4).
    const holds = await store.spaces.listForAccount(account.accountId);
    const writable = holds.some(
      (space) => serverSpaceIds.has(space.id) && space.access === "live" && space.role !== "reader",
    );
    const waiting =
      holds.some((space) => space.access === "held") || lost.some((space) => space.reason === "owner-deleted");
    if (!writable && !waiting) {
      const bootstrapped = await bootstrapPersonalSpace(store, http, account, pullSpaceLocked);
      if (entry.stopped) return;
      if (bootstrapped.ok) {
        serverSpaceIds.add(bootstrapped.spaceId);
        onSpaceUpdated?.(account.accountId, bootstrapped.spaceId);
      }
    }

    for (const spaceId of serverSpaceIds) {
      if (entry.stopped) return;
      const hold = await store.spaces.getForAccount(account.accountId, spaceId);
      if (hold === undefined || hold.access !== "live") continue;
      // Refused edits wait for the User, while comments still go out (N13); Versions wait for a writable role.
      const editable = hold.refusal === null;
      if (
        (editable && (await store.outbox.countPending(account.accountId, spaceId)) > 0) ||
        (await store.comments.countPending(account.accountId, spaceId)) > 0 ||
        (editable && hold.role !== "reader" && (await store.versions.hasPending(account.accountId, spaceId)))
      ) {
        await pusher.flush(account, spaceId);
      }
      if (entry.stopped) return;
      if (editable) fileLane.scheduleUpload(account, spaceId);
    }
  }

  /**
   * Brings one Space the Server lets the Account into up to date: back to `live` after Undo or a new grant, its log
   * and records pulled or its stored roster replayed, a refusal cleared once its role can write again, and, on the
   * Owner's Device, the removals and rotation the log owes (M13, M16, E11). Answers whether anything changed.
   */
  async function syncListedSpace(
    entry: FollowedAccount,
    remote: SpacesAnswer["spaces"][number],
    before: { access: SpaceAccess; role: LocalSpaceRole } | undefined,
    active: boolean,
  ): Promise<boolean> {
    const account = entry.context;
    const { accountId } = account;
    const pullOptions = pullOptionsFor(entry, remote.id);
    const local = await store.spaces.ensureRemote({ id: remote.id, accountId, serverOrigin: account.serverOrigin });
    let changed = before === undefined;
    changed = (await store.spaces.setAccess(accountId, remote.id, "live")) || changed;
    if (
      remote.latest > local.readTo ||
      (await store.membership.latestNumber(remote.id)) === 0 ||
      (await store.refusedEdits.hasPendingRevert(remote.id))
    ) {
      const pulled = await pullSpaceLocked(account, remote.id, pullOptions);
      changed ||= pulled.ok && pulled.applied > 0;
      await store.members.syncRoles(remote.id);
    } else {
      await syncStoredRoster(store, account, remote.id);
      await store.spaces.setReadTo(remote.id, remote.latest, accountId);
    }
    if (entry.stopped) return false;

    const after = await store.spaces.getForAccount(accountId, remote.id);
    if (after === undefined) return changed;
    changed ||= after.role !== before?.role;
    if (after.refusal === "read-only" && after.role !== "reader") {
      changed = (await store.spaces.setRefusal(accountId, remote.id, null)) || changed;
    }
    // A log past the listed number may name Members the list predates, so it waits for the next list.
    const current = (await store.membership.latestNumber(remote.id)) <= remote.latest;
    if (!active || after.role !== "owner" || !current) return changed;
    const membership = (await loadSpaceKeys(store, account, remote.id))?.membership;
    if (membership === undefined) return changed;
    const owed = planAutoRekey(membership, account.userId, new Set(remote.members), await pinnedKeysOf(store, account));
    if (owed.length === 0) return changed;
    const posted = await writeAndPostMembership(store, http, account, remote.id, owed);
    if (!posted.ok) return changed;
    await pullSpaceLocked(account, remote.id, pullOptions);
    return true;
  }

  async function handleEvent(entry: FollowedAccount, event: SpaceEvent): Promise<void> {
    if (entry.stopped) return;
    const account = entry.context;
    const local = await store.spaces.getForAccount(account.accountId, event.space);
    if (entry.stopped) return;
    // A membership change may grant, recast, or take away the Space, so it is judged as the Space list says (M12, D6).
    if (local === undefined || event.members === true) {
      await syncAccount(entry);
      return;
    }
    if (event.latest > local.readTo) {
      const pulled = await pullSpaceLocked(account, event.space, pullOptionsFor(entry, event.space));
      if (!entry.stopped && pulled.ok && pulled.applied > 0) {
        onSpaceUpdated?.(account.accountId, event.space);
      }
      if (
        !entry.stopped &&
        pulled.ok &&
        local.access === "live" &&
        local.refusal === null &&
        local.role !== "reader" &&
        (await store.versions.hasPending(account.accountId, event.space))
      ) {
        pusher.schedule(account, event.space);
      }
    }
  }

  /** Makes sure the Server has a Space created on this Device before its membership changes (M2). */
  async function ensureUploaded(entry: FollowedAccount, spaceId: string): Promise<void> {
    const hold = await store.spaces.getForAccount(entry.context.accountId, spaceId);
    if (hold === undefined) throw new Error(noAccessMessage);
    if (hold.accountReadTo !== null) return;
    const uploaded = await uploadLocalSpace(store, http, entry.context, spaceId);
    if (!uploaded.ok) throw new Error(refusalMessage(uploaded));
  }

  /** Sends pending edits, comments, and uploads before leaving, failing unless already refused. */
  async function flushBeforeLeaving(account: SyncAccountContext, spaceId: string): Promise<void> {
    if (await store.refusedEdits.hasPendingRevert(spaceId)) {
      const entry = accounts.get(account.accountId);
      const pulled = await pullSpaceLocked(account, spaceId, entry ? pullOptionsFor(entry, spaceId) : {});
      if (!pulled.ok && pulled.refusal !== "not-a-member") throw new Error(refusalMessage(pulled));
    }
    const pushed = await pusher.flush(account, spaceId);
    if (
      !pushed.ok &&
      (pushed.waiting !== undefined || (pushed.refusal !== "read-only" && pushed.refusal !== "not-a-member"))
    ) {
      const waitingMessage =
        pushed.waiting === "comments" ? waitingOtherAccountCommentsMessage : waitingOtherAccountMessage;
      throw new Error(pushed.waiting ? waitingMessage : refusalMessage(pushed));
    }
    const uploaded = await fileLane.flushUploads(account, spaceId);
    if (!uploaded.ok && uploaded.refusal !== "read-only" && uploaded.refusal !== "not-a-member") {
      throw new Error(refusalMessage(uploaded));
    }
  }

  /**
   * Pulls `spaceId` while holding its Space lock. If a prior revert left other Accounts' edits waiting on a clean
   * pull, pulls onto a clean empty copy with pre-revert Page fallbacks, checks every document's Yjs causal
   * dependencies, and clears the pending revert only once the pull succeeds.
   */
  async function pullWithPendingRevert(
    account: SyncAccountContext,
    spaceId: string,
    options: PullOptions = {},
  ): Promise<{ result: PullResult; resolvedRevert: boolean }> {
    const fallbacks = await store.refusedEdits.preparePendingRevert(spaceId);
    if (fallbacks === undefined) {
      return { result: await pullSpace(store, http, account, spaceId, options), resolvedRevert: false };
    }
    let result: PullResult;
    try {
      result = await pullSpace(store, http, account, spaceId, { ...options, erasedFallbacks: fallbacks });
    } catch (error: unknown) {
      await reapplyPendingOffline(spaceId);
      throw error;
    }
    if (!result.ok) {
      await reapplyPendingOffline(spaceId);
      return { result, resolvedRevert: false };
    }
    await reapplyPendingClean(spaceId, fallbacks);
    await store.refusedEdits.clearPendingRevert(spaceId);
    return { result, resolvedRevert: true };
  }

  /**
   * Applies remaining Accounts' pending edits locally while offline so edits with no missing dependencies stay visible
   * until the next online pull finishes reverting the Space cleanly.
   */
  async function reapplyPendingOffline(spaceId: string): Promise<void> {
    for (const item of await store.outbox.listAllPending(spaceId)) {
      const account = await store.accounts.get(item.accountId);
      if (item.document === nameDocument) {
        await store.spaces.applyRemoteNameUpdate(spaceId, item.content, item.createdAt);
      } else if (item.document === treeDocument) {
        await store.notes.replayPendingTreeUpdate(
          spaceId,
          item.accountId,
          item.content,
          item.createdAt,
          account?.userId,
        );
      } else {
        await store.notes.replayPendingNoteUpdate(
          spaceId,
          item.accountId,
          item.document,
          item.content,
          item.createdAt,
          account?.userId,
          item.kind,
        );
      }
    }
  }

  /**
   * Reapplies remaining Accounts' pending edits in causal order onto the freshly pulled Server state. Any Note, tree,
   * or name delta whose Yjs dependencies were dropped with the reverted Account's edits is moved out of the outbox and
   * preserved as a refused edit instead of staying stranded.
   */
  async function reapplyPendingClean(
    spaceId: string,
    fallbacks: ReadonlyMap<string, ErasedNoteFallback>,
  ): Promise<void> {
    const latestFallbacks = new Map(fallbacks);
    for (const item of await store.outbox.listAllPending(spaceId)) {
      const account = await store.accounts.get(item.accountId);
      if (item.document === nameDocument) {
        const current = await store.spaces.readDocumentState(spaceId, nameDocument);
        if (hasUnappliedDependencies(current?.state ?? emptyNameAndLook, item.content)) {
          await store.refusedEdits.keepRevertedSpaceChange(item.accountId, spaceId, item.id);
          continue;
        }
        await store.spaces.applyRemoteNameUpdate(spaceId, item.content, item.createdAt);
      } else if (item.document === treeDocument) {
        const current = await store.spaces.readDocumentState(spaceId, treeDocument);
        if (hasUnappliedDependencies(current?.state ?? emptyTreeState, item.content)) {
          await store.refusedEdits.keepRevertedSpaceChange(item.accountId, spaceId, item.id);
          continue;
        }
        await store.notes.replayPendingTreeUpdate(
          spaceId,
          item.accountId,
          item.content,
          item.createdAt,
          account?.userId,
        );
      } else {
        const current = await store.spaces.readDocumentState(spaceId, item.document);
        if (hasUnappliedDependencies(current?.state ?? emptyNoteState, item.content)) {
          const base = latestFallbacks.get(item.document)?.state ?? current?.state ?? emptyNoteState;
          const doc = new NoteDoc(mergeDocumentUpdates([base, item.content]));
          let snapshot: ErasedNoteFallback;
          try {
            snapshot = { title: doc.title, state: doc.state };
          } finally {
            doc.destroy();
          }
          latestFallbacks.set(item.document, snapshot);
          await store.refusedEdits.keepRevertedEdit(item.accountId, spaceId, item.document, item.id, snapshot, now());
          continue;
        }
        await store.notes.replayPendingNoteUpdate(
          spaceId,
          item.accountId,
          item.document,
          item.content,
          item.createdAt,
          account?.userId,
          item.kind,
        );
      }
    }
  }

  /** Wakes other followed live Accounts holding `spaceId` once their pending edits, comments, or Versions unblock. */
  async function schedulePendingPushers(spaceId: string, excludeAccountId?: string): Promise<void> {
    const { holders } = await store.spaces.listHolders(spaceId);
    for (const holder of holders) {
      if (holder.accountId === excludeAccountId || holder.access !== "live") continue;
      const candidate = accounts.get(holder.accountId);
      if (candidate === undefined || candidate.stopped) continue;
      const pending =
        (await store.outbox.countPending(holder.accountId, spaceId)) > 0 ||
        (await store.comments.countPending(holder.accountId, spaceId)) > 0 ||
        (await store.versions.hasPending(holder.accountId, spaceId));
      if (pending) pusher.schedule(candidate.context, spaceId);
    }
  }

  async function notifyOtherHolders(spaceId: string, excludeAccountId: string): Promise<void> {
    const { holders } = await store.spaces.listHolders(spaceId);
    for (const holder of holders) {
      if (holder.accountId === excludeAccountId) continue;
      laneCallbacks.onSpaceUpdated(holder.accountId, spaceId);
    }
  }

  return {
    async follow(account) {
      this.stop(account.accountId);
      const follower = createEventsFollower({
        http,
        account,
        onEvent: (event) => void enqueueAccount(entry, () => handleEvent(entry, event)),
        onConnect: () => {
          setConnection(entry, "connected");
          void enqueueAccount(entry, () => (entry.needsInitialSync ? syncAccount(entry) : Promise.resolve()));
        },
        onReconnect: () => {
          setConnection(entry, "connected");
          void enqueueAccount(entry, () => syncAccount(entry));
        },
        onDisconnect: () => setConnection(entry, "offline"),
        onFatalRefusal: (refusal, status) => {
          const next: ConnectionState =
            refusal === "server-too-old"
              ? "server-too-old"
              : refusal === "app-too-old" || status === 426
                ? "app-too-old"
                : refusal === "deleted"
                  ? "deleted"
                  : refusal === "disabled" || status === 403
                    ? "disabled"
                    : "unauthorized";
          const changed = entry.connection !== next;
          setConnection(entry, next);
          if (refusal === "deleted" && changed && !entry.stopped) {
            // A10, D4, D6: GET /spaces still answers a deleted User with held/lost Spaces and the undo deadline.
            void enqueueAccount(entry, () => syncAccount(entry));
          }
          if (changed && !entry.stopped) onError?.(account.accountId, new Error(`Events stream refused: ${refusal}`));
        },
      });
      const entry: FollowedAccount = {
        context: account,
        follower,
        queue: Promise.resolve(),
        stopped: false,
        needsInitialSync: true,
        connection: "connecting",
      };
      accounts.set(account.accountId, entry);
      // Subscribe before the initial snapshot so events emitted during catch-up queue behind syncAccount.
      entry.follower.start();
      await enqueueAccount(entry, () => syncAccount(entry));
    },

    connectionState(accountId) {
      return accounts.get(accountId)?.connection ?? "offline";
    },

    syncNow(accountId) {
      const entry = accounts.get(accountId);
      if (!entry) return Promise.resolve();
      return enqueueAccount(entry, () => syncAccount(entry));
    },

    notifyLocalEdit(accountId, spaceId) {
      const entry = accounts.get(accountId);
      if (!entry || entry.stopped) return;
      pusher.schedule(entry.context, spaceId);
    },

    flushSpace(accountId, spaceId) {
      const entry = accounts.get(accountId);
      if (!entry || entry.stopped) return Promise.resolve({ ok: true, pushed: 0, checkpointsSent: 0 });
      return pusher.flush(entry.context, spaceId);
    },

    notifyAttachmentAdded(accountId, spaceId) {
      const entry = accounts.get(accountId);
      if (!entry || entry.stopped) return;
      fileLane.scheduleUpload(entry.context, spaceId);
    },

    downloadAttachment(accountId, spaceId, attachmentId) {
      const entry = accounts.get(accountId);
      if (!entry || entry.stopped) return Promise.resolve({ ok: false, status: 0 });
      return fileLane.ensureDownloaded(entry.context, spaceId, attachmentId);
    },

    async eraseFromTrash(accountId, spaceId, edit) {
      const entry = accounts.get(accountId);
      if (!entry || entry.stopped) {
        return { ok: false, reason: "offline", message: "Connect to the server to erase permanently." };
      }
      const account = entry.context;
      const pullOptions = pullOptionsFor(entry, spaceId);
      try {
        const flushed = await pusher.flush(account, spaceId);
        // Permanent erasure only depends on edits being flushed; a comment waiting on another Account is independent.
        if (!flushed.ok && (flushed.waiting !== "comments" || flushed.refusal !== undefined)) {
          return {
            ok: false,
            reason:
              flushed.waiting === "edits" || flushed.refusal !== undefined
                ? "refused"
                : flushed.status === 0
                  ? "offline"
                  : "refused",
            message:
              flushed.waiting === "edits"
                ? waitingOtherAccountMessage
                : flushed.refusal === "read-only"
                  ? "You don't have permission to erase in this space."
                  : "Connect to the server to erase permanently.",
          };
        }
        const uploaded = await fileLane.flushUploads(account, spaceId);
        if (!uploaded.ok) {
          return {
            ok: false,
            reason: uploaded.status === 0 ? "offline" : "refused",
            message:
              uploaded.refusal === "read-only"
                ? "You don't have permission to erase in this space."
                : "Connect to the server to erase permanently.",
          };
        }
        const initialPull = await pullSpaceLocked(account, spaceId, pullOptions);
        if (!initialPull.ok) {
          return {
            ok: false,
            reason: initialPull.status === 0 ? "offline" : "refused",
            message: "Connect to the server to erase permanently.",
          };
        }
        if (initialPull.applied > 0) laneCallbacks.onSpaceUpdated(accountId, spaceId);

        for (let attempt = 0; attempt < 3; attempt++) {
          const plan = await store.notes.previewErase(spaceId, edit);
          if (plan === undefined) {
            return {
              ok: false,
              reason: "revived",
              message:
                edit.type === "emptyTrash"
                  ? "Trash is already empty."
                  : "That item is no longer in Trash (it may have been edited on another device).",
            };
          }
          const keyState = await loadSpaceKeys(store, account, spaceId);
          if (!keyState) {
            return { ok: false, reason: "refused", message: "Could not unlock this space's key." };
          }
          const sealed = await sealRecord(
            {
              space: spaceId,
              kind: "change",
              document: treeDocument,
              id: crypto.randomUUID(),
              key: keyState.membership.key,
              author: account.userId,
              read: plan.readTo,
            },
            plan.delta,
            keyState.currentKey,
            account.keys.signing,
          );
          const res = await http.postErase(account.serverOrigin, account.token, spaceId, {
            read: plan.readTo,
            tree: recordToWire(sealed),
            notes: plan.erasedNoteIds,
            attachments: plan.unreferencedAttachmentIds,
          });
          if (!res.ok) {
            if (res.refusal === "outdated" || res.refusal === "old-key") {
              const pulled = await pullSpaceLocked(account, spaceId, pullOptions);
              if (pulled.ok && pulled.applied > 0) laneCallbacks.onSpaceUpdated(accountId, spaceId);
              if (!pulled.ok) {
                return { ok: false, reason: "offline", message: "Connect to the server to erase permanently." };
              }
              continue;
            }
            return {
              ok: false,
              reason: res.status === 0 ? "offline" : "refused",
              message:
                res.refusal === "read-only"
                  ? "You don't have permission to erase in this space."
                  : "Could not erase permanently. Try again.",
            };
          }

          await store.notes.applyRemoteTreeUpdate(spaceId, plan.delta, now(), account.userId);
          if (res.data.number === plan.readTo + 1) {
            await store.spaces.setReadTo(spaceId, res.data.number, account.accountId);
          }
          const removedFiles = await store.attachments.removeMany(spaceId, plan.unreferencedAttachmentIds);
          await removeAttachmentFiles(removedFiles);
          laneCallbacks.onSpaceUpdated(accountId, spaceId);
          return { ok: true, erasedNotes: plan.erasedNoteIds, removedFiles };
        }
        return {
          ok: false,
          reason: "refused",
          message: "This space kept changing while erasing. Try again.",
        };
      } catch (error: unknown) {
        onError?.(accountId, error);
        return { ok: false, reason: "refused", message: "Could not erase permanently. Try again." };
      }
    },

    listPeople(accountId) {
      return serialize(accountId, async (entry) => {
        const people = await syncPeople(store, http, entry.context);
        if (people === undefined) throw new Error(offlineMessage);
        if (people.state === "deleted") throw new Error(refusalMessage({ refusal: "deleted" }));
        return people.shareable;
      });
    },

    updateMembers(accountId, spaceId, changes) {
      return serialize(accountId, async (entry) => {
        await ensureUploaded(entry, spaceId);
        const result = await updateMembers(
          store,
          http,
          entry.context,
          spaceId,
          changes,
          (options) => pullSpaceLocked(entry.context, spaceId, options),
          pullOptionsFor(entry, spaceId),
        );
        if (!result.ok) throw new Error("reason" in result ? notOwnerMessage : refusalMessage(result));
        laneCallbacks.onSpaceUpdated(accountId, spaceId);
        return { missing: result.missing };
      });
    },

    handOverSpace(accountId, spaceId, toUsername) {
      return serialize(accountId, async (entry) => {
        await ensureUploaded(entry, spaceId);
        await flushBeforeLeaving(entry.context, spaceId);
        const pullOptions = pullOptionsFor(entry, spaceId);
        const result = await handOverSpace(
          store,
          http,
          entry.context,
          spaceId,
          toUsername,
          (options) => pullSpaceLocked(entry.context, spaceId, options),
          pullOptions,
        );
        if (!result.ok) {
          if (!("reason" in result)) throw new Error(refusalMessage(result));
          throw new Error(result.reason === "not-owner" ? notOwnerMessage : `${toUsername} is not in this space.`);
        }
        await loseSpace(accountId, spaceId);
      });
    },

    leaveSpace(accountId, spaceId) {
      return serialize(accountId, async (entry) => {
        await flushBeforeLeaving(entry.context, spaceId);
        const { serverOrigin, token } = entry.context;
        const left = await http.leaveSpace(serverOrigin, token, spaceId);
        if (!left.ok && left.refusal !== "not-a-member") {
          throw new Error(left.refusal === "bad-request" ? ownerLeaveMessage : refusalMessage(left));
        }
        await loseSpace(accountId, spaceId);
      });
    },

    deleteSpace(accountId, spaceId) {
      return serialize(accountId, async (entry) => {
        const hold = await store.spaces.getForAccount(accountId, spaceId);
        if (hold === undefined) throw new Error(noAccessMessage);
        if (hold.accountReadTo !== null) {
          const { serverOrigin, token } = entry.context;
          const deleted = await http.deleteSpace(serverOrigin, token, spaceId);
          if (!deleted.ok && deleted.refusal !== "not-a-member") {
            throw new Error(deleted.refusal === "not-owner" ? notOwnerMessage : refusalMessage(deleted));
          }
        }
        await deleteDroppedFiles(await store.spaces.detachAccount(accountId, spaceId));
        onSpaceUpdated?.(accountId, spaceId);
      });
    },

    dropRefusedEdits(accountId, spaceId, noteId) {
      return serialize(accountId, async (entry) => {
        const hold = await store.spaces.getForAccount(accountId, spaceId);
        if (hold === undefined) return;
        if (hold.access === "lost" && noteId === undefined) {
          let resolvedRevert = false;
          await withSpaceLock(spaceId, async () => {
            const { dropped, sharedRemaining } = await store.refusedEdits.detachAndResetIfShared(accountId, spaceId);
            await deleteDroppedFiles(dropped);
            if (!sharedRemaining) return;
            const { holders } = await store.spaces.listHolders(spaceId);
            const liveHolder = holders
              .filter((holder) => holder.access === "live")
              .map((holder) => accounts.get(holder.accountId))
              .find((candidate) => candidate !== undefined && !candidate.stopped);
            if (liveHolder !== undefined) {
              try {
                const pulled = await pullWithPendingRevert(
                  liveHolder.context,
                  spaceId,
                  pullOptionsFor(liveHolder, spaceId),
                );
                resolvedRevert = pulled.resolvedRevert;
              } catch {
                // Offline: pullWithPendingRevert already reapplied remaining Accounts' edits locally.
              }
            } else {
              await reapplyPendingOffline(spaceId);
            }
          });
          if (resolvedRevert) await schedulePendingPushers(spaceId);
          await notifyOtherHolders(spaceId, accountId);
          onSpaceUpdated?.(accountId, spaceId);
          return;
        }
        if (hold.refusal === "read-only" && noteId === undefined) {
          if (hold.access === "held") {
            throw new Error(
              "This space is read-only while its owner's account is deleted. Drop unsaved edits once it reopens.",
            );
          }
          let resolvedRevert = false;
          await withSpaceLock(spaceId, async () => {
            await deleteDroppedFiles(await store.refusedEdits.revert(accountId, spaceId));
            try {
              // Pulling from the start restores the Server's state; offline, the next sync does.
              const pulled = await pullWithPendingRevert(entry.context, spaceId, pullOptionsFor(entry, spaceId));
              resolvedRevert = pulled.resolvedRevert;
            } catch {
              // Offline: pullWithPendingRevert already reapplied remaining Accounts' edits locally.
            }
          });
          if (resolvedRevert) await schedulePendingPushers(spaceId);
          await notifyOtherHolders(spaceId, accountId);
        } else {
          await store.refusedEdits.dropKept(accountId, spaceId, noteId);
        }
        laneCallbacks.onSpaceUpdated(accountId, spaceId);
      });
    },

    stop(accountId) {
      const entry = accounts.get(accountId);
      if (!entry) return;
      entry.stopped = true;
      entry.follower.stop();
      pusher.cancelAccount(accountId);
      fileLane.stop(accountId);
      accounts.delete(accountId);
    },

    stopAll() {
      for (const accountId of [...accounts.keys()]) {
        this.stop(accountId);
      }
      pusher.cancelAll();
      fileLane.stopAll();
    },
  };
}

const offlineMessage = "Connect to the server to change who is in this space.";
const noAccessMessage = "This account does not have access to that space.";
const notOwnerMessage = "Only the space's owner can do that.";
const ownerLeaveMessage = "Hand this space to another member before leaving it.";
const waitingOtherAccountMessage = "Finish or drop another account's pending edits on this device first.";
const waitingOtherAccountCommentsMessage = "Wait for another account on this device to finish sending its comments.";

function refusalMessage({ refusal }: { refusal?: RefusalCode }): string {
  switch (refusal) {
    case undefined:
      return offlineMessage;
    case "not-a-member":
      return noAccessMessage;
    case "not-owner":
      return notOwnerMessage;
    case "deleted":
    case "disabled":
      return "This account can no longer change spaces on this server.";
    default:
      return "The server refused that change. Try again.";
  }
}

export type { SyncAccountContext } from "./keys";
export { PUSH_DEBOUNCE_MS, type PushResult } from "./pusher";
export type { DownloadResult, UploadResult } from "./file-lane";

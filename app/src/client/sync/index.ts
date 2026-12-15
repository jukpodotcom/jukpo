// Shared decomposed sync engine coordinating /events, debounced outbox pushing, paginated pulling, checkpoints,
// bootstrap, permanent erasure, and the separate Attachment file lane.
import type { SpaceEvent } from "@jukpo/core";
import { recordToWire, sealRecord, treeDocument } from "@jukpo/core/record";
import type { ConnectionState } from "../../bridge";
import type { AttachmentStore, HttpClient } from "../ports";
import type { AttachmentFile, Store, TrashErasure } from "../store";
import { bootstrapPersonalSpace, uploadLocalSpace } from "./bootstrap";
import { createEventsFollower, type EventsFollower } from "./events-follower";
import { createFileLane, type DownloadResult } from "./file-lane";
import { createSyncHttp } from "./http";
import { loadSpaceKeys, type SyncAccountContext } from "./keys";
import { pullSpace } from "./puller";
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
  onConnectionChange?: (accountId: string, state: ConnectionState) => void;
  onError?: (accountId: string, error: unknown) => void;
};

export type SyncEngine = {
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
  onConnectionChange,
  onError,
}: SyncEngineOptions): SyncEngine {
  const http = createSyncHttp(fetch);
  const removeAttachmentFiles = async (files: readonly AttachmentFile[]): Promise<void> => {
    for (const file of files) await attachments.remove(file.spaceId, file.id);
  };
  const laneCallbacks = {
    onSpaceUpdated: (accountId: string, spaceId: string) => {
      const current = accounts.get(accountId);
      if (current && !current.stopped) onSpaceUpdated?.(accountId, spaceId);
    },
    onNoteUpdated: (accountId: string, spaceId: string, noteId: string, update: Uint8Array) => {
      const current = accounts.get(accountId);
      if (current && !current.stopped) onNoteUpdated?.(accountId, spaceId, noteId, update);
    },
    onAttachmentsRemoved: removeAttachmentFiles,
    onError: (accountId: string, _spaceId: string, error: unknown) => {
      const current = accounts.get(accountId);
      if (current && !current.stopped) onError?.(accountId, error);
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

  const pullOptionsFor = (entry: FollowedAccount, spaceId: string) => ({
    shouldStop: () => entry.stopped,
    onNoteUpdated: (noteId: string, update: Uint8Array) => {
      if (!entry.stopped) onNoteUpdated?.(entry.context.accountId, spaceId, noteId, update);
    },
    onAttachmentsRemoved: removeAttachmentFiles,
  });

  async function syncAccount(entry: FollowedAccount): Promise<void> {
    if (entry.stopped) return;
    const account = entry.context;
    const listed = await http.listSpaces(account.serverOrigin, account.token);
    if (entry.stopped || !listed.ok) return;
    entry.needsInitialSync = false;

    await store.accounts.updateSyncState(account.accountId, {
      serverName: listed.data.serverName,
      serverHistory: listed.data.history,
      lastSyncedAt: now(),
      deletedUntil: listed.data.deletedUntil,
    });
    if (entry.stopped) return;

    const localSpaces = await store.spaces.listForAccount(account.accountId);
    if (entry.stopped) return;
    const localSpaceIds = new Set(localSpaces.map((space) => space.id));
    const serverSpaceIds = new Set<string>();
    for (const remote of listed.data.spaces) {
      if (entry.stopped) return;
      serverSpaceIds.add(remote.id);
      const local = await store.spaces.ensureRemote({
        id: remote.id,
        accountId: account.accountId,
        serverOrigin: account.serverOrigin,
      });
      if (entry.stopped) return;
      let changed = !localSpaceIds.has(remote.id);
      if (remote.latest > local.readTo) {
        const pulled = await pullSpace(store, http, account, remote.id, pullOptionsFor(entry, remote.id));
        if (entry.stopped) return;
        changed ||= pulled.ok && pulled.applied > 0;
      }
      if (changed && !entry.stopped) {
        onSpaceUpdated?.(account.accountId, remote.id);
      }
    }

    for (const localSpace of localSpaces) {
      if (entry.stopped) return;
      if (!serverSpaceIds.has(localSpace.id) && localSpace.accountReadTo === null) {
        const uploaded = await uploadLocalSpace(store, http, account, localSpace.id);
        if (entry.stopped) return;
        if (uploaded.ok) {
          serverSpaceIds.add(localSpace.id);
        }
      }
    }

    if (entry.stopped) return;

    // M20 / M21: if the User still has no Spaces on the Server, bootstrap a Personal Space.
    if (serverSpaceIds.size === 0 && listed.data.deletedUntil === null) {
      const bootstrapped = await bootstrapPersonalSpace(store, http, account);
      if (entry.stopped) return;
      if (bootstrapped.ok) {
        serverSpaceIds.add(bootstrapped.spaceId);
        onSpaceUpdated?.(account.accountId, bootstrapped.spaceId);
      }
    }

    for (const spaceId of serverSpaceIds) {
      if (entry.stopped) return;
      const pending = await store.outbox.countPending(account.accountId, spaceId);
      if (entry.stopped) return;
      if (pending > 0) {
        await pusher.flush(account, spaceId);
      }
      if (entry.stopped) return;
      fileLane.scheduleUpload(account, spaceId);
    }
  }

  async function handleEvent(entry: FollowedAccount, event: SpaceEvent): Promise<void> {
    if (entry.stopped) return;
    const account = entry.context;
    const local = await store.spaces.get(event.space);
    if (entry.stopped) return;
    if (!local) {
      await syncAccount(entry);
      return;
    }
    if (event.latest > local.readTo) {
      const pulled = await pullSpace(store, http, account, event.space, pullOptionsFor(entry, event.space));
      if (!entry.stopped && pulled.ok && pulled.applied > 0) {
        onSpaceUpdated?.(account.accountId, event.space);
      }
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
          setConnection(entry, next);
          if (!entry.stopped) onError?.(account.accountId, new Error(`Events stream refused: ${refusal}`));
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
        if (!flushed.ok) {
          return {
            ok: false,
            reason: flushed.status === 0 ? "offline" : "refused",
            message:
              flushed.refusal === "read-only"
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
        const initialPull = await pullSpace(store, http, account, spaceId, pullOptions);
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
              const pulled = await pullSpace(store, http, account, spaceId, pullOptions);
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

export type { SyncAccountContext } from "./keys";
export { PUSH_DEBOUNCE_MS, type PushResult } from "./pusher";
export type { DownloadResult, UploadResult } from "./file-lane";

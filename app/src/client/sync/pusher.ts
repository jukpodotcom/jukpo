// Debounced (250 ms) pusher: drains pending CRDT edits without stranding concurrent updates, then pending Versions and
// comments, re-sealing each under a rotated key (N12). Sets aside edits the Server refuses (N13), and triggers
// checkpoints.
import type { RefusalCode } from "@jukpo/core";
import { roleIn } from "@jukpo/core/membership";
import { recordToWire, sealRecord, type WireRecord } from "@jukpo/core/record";
import type { AttachmentFile, Store } from "../store";
import { sendCheckpoints } from "./checkpoint";
import type { SyncHttp } from "./http";
import { loadSpaceKeys, type SyncAccountContext } from "./keys";
import type { PullOptions, PullSpaceFn } from "./puller";

export const PUSH_DEBOUNCE_MS = 250;

/** Rotations a push follows before giving up for this run; each re-seals the outbox under the newest key (N12). */
const maxKeyRetries = 3;
/** Wire budget per comment or Version POST batch, so large offline queues stay well under the Server's 16 MB cap. */
const maxBatchBytes = 4 * 1024 * 1024;
const maxBatchCount = 100;
const headerWireBytes = 512;

export type PushResult =
  | { ok: true; pushed: number; checkpointsSent: number }
  | { ok: false; refusal?: RefusalCode; status: number; waiting?: "edits" | "comments" };

export type OutboxPusher = {
  schedule(account: SyncAccountContext, spaceId: string): void;
  flush(account: SyncAccountContext, spaceId: string): Promise<PushResult>;
  cancelAccount(accountId: string): void;
  cancelAll(): void;
};

type PusherCallbacks = {
  pullSpace: PullSpaceFn;
  onSpaceUpdated?: (accountId: string, spaceId: string) => void;
  /** Called after pending records are acknowledged so another Account waiting on the same document can push. */
  onPushed?: (accountId: string, spaceId: string) => void;
  /** The Server refused the Account's writes to the Space because it became a Reader or lost the Space (N13). */
  onRefused?: (accountId: string, spaceId: string, refusal: "read-only" | "not-a-member") => Promise<void> | void;
  onNoteUpdated?: (accountId: string, spaceId: string, noteId: string, update: Uint8Array) => void;
  onCommentsUpdated?: (accountId: string, spaceId: string, noteId: string) => void;
  onVersionsUpdated?: (accountId: string, spaceId: string, noteId: string) => void;
  onAttachmentsRemoved?: (files: readonly AttachmentFile[]) => Promise<void> | void;
  onError?: (accountId: string, spaceId: string, error: unknown) => void;
};

export function createOutboxPusher(store: Store, http: SyncHttp, callbacks: PusherCallbacks): OutboxPusher {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const inFlight = new Map<string, Promise<PushResult>>();
  const dirty = new Set<string>();
  const generations = new Map<string, number>();

  const keyFor = (accountId: string, spaceId: string): string => `${accountId}:${spaceId}`;

  const flush = (account: SyncAccountContext, spaceId: string): Promise<PushResult> => {
    const key = keyFor(account.accountId, spaceId);
    const generation = generations.get(account.accountId) ?? 0;
    const isCancelled = (): boolean => (generations.get(account.accountId) ?? 0) !== generation;
    const pendingTimer = timers.get(key);
    if (pendingTimer !== undefined) {
      clearTimeout(pendingTimer);
      timers.delete(key);
    }

    const active = inFlight.get(key);
    if (active) {
      dirty.add(key);
      return active;
    }

    const run = (async (): Promise<PushResult> => {
      let resyncAfter = false;
      try {
        let totalPushed = 0;
        let totalCheckpoints = 0;
        for (;;) {
          if (isCancelled()) {
            return { ok: false, status: 0 };
          }
          dirty.delete(key);
          const result = await drainSpace(store, http, account, spaceId, callbacks);
          if (isCancelled()) {
            return { ok: false, status: 0 };
          }
          if (!result.ok) {
            resyncAfter = dirty.has(key) && (result.refusal === "read-only" || result.waiting !== undefined);
            return result;
          }
          totalPushed += result.pushed;
          totalCheckpoints += result.checkpointsSent;
          if (!dirty.has(key)) {
            return { ok: true, pushed: totalPushed, checkpointsSent: totalCheckpoints };
          }
        }
      } finally {
        if (!isCancelled()) {
          inFlight.delete(key);
          dirty.delete(key);
          if (resyncAfter) {
            void flush(account, spaceId).catch((error: unknown) => {
              callbacks.onError?.(account.accountId, spaceId, error);
            });
          }
        }
      }
    })();
    inFlight.set(key, run);
    return run;
  };

  return {
    schedule(account, spaceId) {
      const key = keyFor(account.accountId, spaceId);
      if (inFlight.has(key)) {
        dirty.add(key);
        return;
      }
      const existing = timers.get(key);
      if (existing !== undefined) clearTimeout(existing);
      const timer = setTimeout(() => {
        timers.delete(key);
        void flush(account, spaceId).catch((error: unknown) => {
          callbacks.onError?.(account.accountId, spaceId, error);
        });
      }, PUSH_DEBOUNCE_MS);
      timers.set(key, timer);
    },

    flush,

    cancelAccount(accountId) {
      generations.set(accountId, (generations.get(accountId) ?? 0) + 1);
      const prefix = `${accountId}:`;
      for (const [key, timer] of timers) {
        if (key.startsWith(prefix)) {
          clearTimeout(timer);
          timers.delete(key);
        }
      }
      for (const key of inFlight.keys()) {
        if (key.startsWith(prefix)) inFlight.delete(key);
      }
      for (const key of dirty) {
        if (key.startsWith(prefix)) dirty.delete(key);
      }
    },

    cancelAll() {
      for (const accountId of generations.keys()) {
        generations.set(accountId, (generations.get(accountId) ?? 0) + 1);
      }
      for (const key of inFlight.keys()) {
        const accountId = key.split(":")[0];
        if (accountId !== undefined) {
          generations.set(accountId, (generations.get(accountId) ?? 0) + 1);
        }
      }
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      inFlight.clear();
      dirty.clear();
    },
  };
}

/**
 * Sends the Account's pending edits, then its pending Versions and comments. Edits the Server refused, or a Space it
 * holds, wait for the User or Undo, and Versions with them; comments go out even after a `read-only` refusal, which is
 * still reported once they have.
 */
async function drainSpace(
  store: Store,
  http: SyncHttp,
  account: SyncAccountContext,
  spaceId: string,
  callbacks: PusherCallbacks,
): Promise<PushResult> {
  const hold = await store.spaces.getForAccount(account.accountId, spaceId);
  if (hold === undefined || hold.access !== "live") return { ok: true, pushed: 0, checkpointsSent: 0 };
  const { onNoteUpdated, onCommentsUpdated, onVersionsUpdated, onAttachmentsRemoved } = callbacks;
  const pullOptions: PullOptions = {
    onNoteUpdated: (noteId, update) => onNoteUpdated?.(account.accountId, spaceId, noteId, update),
    onCommentsUpdated: (noteId) => onCommentsUpdated?.(account.accountId, spaceId, noteId),
    onVersionsUpdated: (noteId) => onVersionsUpdated?.(account.accountId, spaceId, noteId),
    ...(onAttachmentsRemoved ? { onAttachmentsRemoved } : {}),
  };
  const edits =
    hold.refusal === null
      ? await drainOutbox(store, http, account, spaceId, callbacks, pullOptions)
      : { ok: true as const, pushed: 0, checkpointsSent: 0 };
  if (!edits.ok && edits.refusal !== "read-only" && edits.waiting === undefined) return edits;
  const versions = edits.ok
    ? await drainVersions(store, http, account, spaceId, callbacks, pullOptions)
    : { ok: true as const, pushed: 0, checkpointsSent: 0 };
  if (!versions.ok) return versions;
  const comments = await drainComments(store, http, account, spaceId, callbacks, pullOptions);
  if (!comments.ok && comments.waiting === undefined) return comments;
  if (!edits.ok && edits.waiting === "edits") return edits;
  if (!comments.ok) {
    return !edits.ok && edits.refusal !== undefined
      ? { ...comments, status: edits.status, refusal: edits.refusal }
      : comments;
  }
  if (!edits.ok) return edits;
  const pushed = edits.pushed + versions.pushed + comments.pushed;
  return { ok: true, pushed, checkpointsSent: edits.checkpointsSent };
}

async function drainOutbox(
  store: Store,
  http: SyncHttp,
  account: SyncAccountContext,
  spaceId: string,
  callbacks: PusherCallbacks,
  pullOptions: PullOptions,
): Promise<PushResult> {
  const { pullSpace: pull, onSpaceUpdated, onPushed, onRefused } = callbacks;
  let totalPushed = 0;
  let totalCheckpoints = 0;
  let keyRetries = 0;
  let retriedErased = false;

  for (;;) {
    const pending = await store.outbox.listSendable(account.accountId, spaceId);
    if (pending.length === 0) {
      if ((await store.outbox.countPending(account.accountId, spaceId)) > 0) {
        return { ok: false, status: 0, waiting: "edits" };
      }
      return { ok: true, pushed: totalPushed, checkpointsSent: totalCheckpoints };
    }

    const keyState = await loadSpaceKeys(store, account, spaceId);
    if (!keyState) return { ok: false, status: 409 };

    const wireRecords: WireRecord[] = [];
    for (const item of pending) {
      const sealed = await sealRecord(
        {
          space: spaceId,
          kind: item.kind,
          document: item.document,
          id: item.id,
          key: keyState.membership.key,
          author: account.userId,
          read: item.readTo,
        },
        item.content,
        keyState.currentKey,
        account.keys.signing,
      );
      wireRecords.push(recordToWire(sealed));
    }

    const res = await http.postRecords(account.serverOrigin, account.token, spaceId, wireRecords);
    if (!res.ok) {
      if (res.refusal === "old-key" && keyRetries < maxKeyRetries) {
        keyRetries++;
        const pulled = await pull(account, spaceId, pullOptions);
        if (pulled.ok) {
          if (pulled.applied > 0) onSpaceUpdated?.(account.accountId, spaceId);
          continue;
        }
        return pulled;
      }
      if (res.refusal === "erased" && !retriedErased) {
        retriedErased = true;
        const pulled = await pull(account, spaceId, pullOptions);
        if (pulled.ok) {
          const dropped = await store.notes.dropErasedOutbox(account.accountId, spaceId);
          if (pulled.applied > 0 || dropped > 0) onSpaceUpdated?.(account.accountId, spaceId);
          const remaining = await store.outbox.listSendable(account.accountId, spaceId);
          const remainingIds = new Set(remaining.map((item) => item.id));
          if (pending.some((item) => !remainingIds.has(item.id))) continue;
        }
        return { ok: false, status: res.status, refusal: "erased" };
      }
      if (res.refusal === "read-only" || res.refusal === "not-a-member") {
        await onRefused?.(account.accountId, spaceId, res.refusal);
      }
      return { ok: false, status: res.status, ...(res.refusal ? { refusal: res.refusal } : {}) };
    }

    keyRetries = 0;
    retriedErased = false;
    await store.outbox.acknowledge(pending.map((item) => item.id));
    onPushed?.(account.accountId, spaceId);
    totalPushed += pending.length;

    if (res.data.checkpoints.length > 0) {
      const pulled = await pull(account, spaceId, pullOptions);
      if (pulled.ok) {
        if (pulled.applied > 0) onSpaceUpdated?.(account.accountId, spaceId);
        totalCheckpoints += await sendCheckpoints(store, http, account, spaceId, res.data.checkpoints);
      }
    }
  }
}

/**
 * Sends the Account's pending comments in bounded comment-only batches, which the Server takes from any Member. A
 * refusal never sets Page edits aside: only a lost Space (`not-a-member`) is reported via `onRefused`.
 */
async function drainComments(
  store: Store,
  http: SyncHttp,
  account: SyncAccountContext,
  spaceId: string,
  callbacks: PusherCallbacks,
  pullOptions: PullOptions,
): Promise<PushResult> {
  const { pullSpace: pull, onSpaceUpdated, onPushed, onCommentsUpdated, onRefused } = callbacks;
  const { accountId } = account;
  let pushed = 0;
  let keyRetries = 0;
  let retriedErased = false;

  for (;;) {
    const hold = await store.spaces.getForAccount(accountId, spaceId);
    if (hold === undefined || hold.access !== "live") return { ok: true, pushed, checkpointsSent: 0 };
    const { sendable, waitingOnOther } = await store.comments.nextSendable(accountId, spaceId);
    if (sendable.length === 0) {
      if (waitingOnOther) return { ok: false, status: 0, waiting: "comments" };
      return { ok: true, pushed, checkpointsSent: 0 };
    }

    const batch = takeBatch(sendable);
    const spaceBefore = await store.spaces.get(spaceId);
    const keyState = await loadSpaceKeys(store, account, spaceId);
    if (!keyState) return { ok: false, status: 409 };
    const verifiedRole = roleIn(keyState.membership, account.userId);
    const wireRecords: WireRecord[] = [];
    for (const item of batch) {
      const header = {
        space: spaceId,
        kind: "comment" as const,
        document: item.noteId,
        thread: item.threadId,
        ...(item.erases === undefined ? {} : { erases: item.erases }),
        id: item.id,
        key: keyState.membership.key,
        author: account.userId,
        read: item.readTo,
      };
      wireRecords.push(recordToWire(await sealRecord(header, item.payload, keyState.currentKey, account.keys.signing)));
    }

    const res = await http.postRecords(account.serverOrigin, account.token, spaceId, wireRecords);
    if (!res.ok) {
      if (res.refusal === "old-key" && keyRetries < maxKeyRetries) {
        keyRetries++;
        const pulled = await pull(account, spaceId, pullOptions);
        if (!pulled.ok) return pulled;
        if (pulled.applied > 0) onSpaceUpdated?.(accountId, spaceId);
        continue;
      }
      if (res.refusal === "erased" && !retriedErased) {
        retriedErased = true;
        const pulled = await pull(account, spaceId, pullOptions);
        if (pulled.ok) {
          if (pulled.applied > 0) onSpaceUpdated?.(accountId, spaceId);
          // Pulling the erasure drops the erased Pages' comments, unsent ones included.
          const { sendable: next } = await store.comments.nextSendable(accountId, spaceId);
          const remaining = new Set(next.map((item) => item.id));
          if (batch.some((item) => !remaining.has(item.id))) continue;
        }
        return { ok: false, status: res.status, refusal: "erased" };
      }
      if (res.refusal === "not-a-member") await onRefused?.(accountId, spaceId, res.refusal);
      return { ok: false, status: res.status, ...(res.refusal ? { refusal: res.refusal } : {}) };
    }

    keyRetries = 0;
    retriedErased = false;
    if (res.data.numbers.length !== batch.length) return { ok: false, status: 502 };
    const filed = batch.flatMap((item, index) => {
      const recordNumber = res.data.numbers[index];
      return recordNumber === undefined ? [] : [{ id: item.id, recordNumber }];
    });
    for (const noteId of await store.comments.acknowledgePending(spaceId, filed, verifiedRole)) {
      onCommentsUpdated?.(accountId, spaceId, noteId);
    }
    onPushed?.(accountId, spaceId);
    pushed += batch.length;

    const expectedStart = (spaceBefore?.readTo ?? 0) + 1;
    if (res.data.numbers.some((number, index) => number !== expectedStart + index)) {
      // Intervening Server entries may include a role change that judges these comments at their filed numbers.
      const pulled = await pull(account, spaceId, pullOptions);
      if (pulled.ok && pulled.applied > 0) onSpaceUpdated?.(accountId, spaceId);
    }
  }
}

/**
 * Sends the Account's pending Versions once its edits are all sent, so each follows the edits it saw (N9). A Reader's
 * Versions wait unsent, without holding up their comments, until they may write again (N5, N13).
 */
async function drainVersions(
  store: Store,
  http: SyncHttp,
  account: SyncAccountContext,
  spaceId: string,
  callbacks: PusherCallbacks,
  pullOptions: PullOptions,
): Promise<PushResult> {
  const { pullSpace: pull, onSpaceUpdated, onPushed, onVersionsUpdated, onRefused } = callbacks;
  const { accountId } = account;
  let pushed = 0;
  let keyRetries = 0;
  let retriedErased = false;

  for (;;) {
    const hold = await store.spaces.getForAccount(accountId, spaceId);
    if (hold === undefined || hold.access !== "live" || hold.refusal !== null || hold.role === "reader") {
      return { ok: true, pushed, checkpointsSent: 0 };
    }
    const batch = takeBatch(await store.versions.nextSendable(accountId, spaceId));
    if (batch.length === 0) return { ok: true, pushed, checkpointsSent: 0 };
    const spaceBefore = await store.spaces.get(spaceId);

    const keyState = await loadSpaceKeys(store, account, spaceId);
    if (!keyState) return { ok: false, status: 409 };
    const wireRecords: WireRecord[] = [];
    for (const item of batch) {
      const header = {
        space: spaceId,
        kind: "version" as const,
        document: item.noteId,
        id: item.id,
        key: keyState.membership.key,
        author: account.userId,
        read: item.readTo,
        saved: item.savedAt,
      };
      wireRecords.push(recordToWire(await sealRecord(header, item.payload, keyState.currentKey, account.keys.signing)));
    }

    const res = await http.postRecords(account.serverOrigin, account.token, spaceId, wireRecords);
    if (!res.ok) {
      if (res.refusal === "old-key" && keyRetries < maxKeyRetries) {
        keyRetries++;
        const pulled = await pull(account, spaceId, pullOptions);
        if (!pulled.ok) return pulled;
        if (pulled.applied > 0) onSpaceUpdated?.(accountId, spaceId);
        continue;
      }
      if (res.refusal === "erased" && !retriedErased) {
        retriedErased = true;
        const pulled = await pull(account, spaceId, pullOptions);
        if (pulled.ok) {
          if (pulled.applied > 0) onSpaceUpdated?.(accountId, spaceId);
          // Pulling the erasure drops the erased Pages' Versions, unsent ones included.
          const remaining = new Set((await store.versions.nextSendable(accountId, spaceId)).map((item) => item.id));
          if (batch.some((item) => !remaining.has(item.id))) continue;
        }
        return { ok: false, status: res.status, refusal: "erased" };
      }
      if (res.refusal === "read-only") {
        // The pull records the new role, so these Versions wait without being offered again.
        const pulled = await pull(account, spaceId, pullOptions);
        if (pulled.ok && pulled.applied > 0) onSpaceUpdated?.(accountId, spaceId);
        return { ok: true, pushed, checkpointsSent: 0 };
      }
      if (res.refusal === "not-a-member") await onRefused?.(accountId, spaceId, res.refusal);
      return { ok: false, status: res.status, ...(res.refusal ? { refusal: res.refusal } : {}) };
    }

    keyRetries = 0;
    retriedErased = false;
    if (res.data.numbers.length !== batch.length) return { ok: false, status: 502 };
    const expectedStart = (spaceBefore?.readTo ?? 0) + 1;
    if (res.data.numbers.some((number, index) => number !== expectedStart + index)) {
      // Pull intervening Server entries first so any newer Version lands before acknowledging and thinning locally.
      const pulled = await pull(account, spaceId, pullOptions);
      if (pulled.ok && pulled.applied > 0) onSpaceUpdated?.(accountId, spaceId);
    }
    const filed = batch.flatMap((item, index) => {
      const recordNumber = res.data.numbers[index];
      return recordNumber === undefined ? [] : [{ id: item.id, recordNumber }];
    });
    for (const noteId of await store.versions.acknowledgePending(spaceId, filed)) {
      onVersionsUpdated?.(accountId, spaceId, noteId);
    }
    onPushed?.(accountId, spaceId);
    pushed += batch.length;
  }
}

function takeBatch<T extends { payload: Uint8Array }>(items: readonly T[]): T[] {
  const batch: T[] = [];
  let wireBytes = 0;
  for (const item of items) {
    const estimate = Math.ceil((item.payload.byteLength * 4) / 3) + headerWireBytes;
    if (batch.length > 0 && (batch.length >= maxBatchCount || wireBytes + estimate > maxBatchBytes)) {
      break;
    }
    batch.push(item);
    wireBytes += estimate;
  }
  return batch;
}

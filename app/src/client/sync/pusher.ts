// Debounced (250 ms) outbox pusher: drains pending CRDT edits without stranding concurrent updates, re-seals them
// under a rotated key (N12), sets aside edits the Server refuses (N13), and triggers checkpoints.
import type { RefusalCode } from "@jukpo/core";
import { recordToWire, sealRecord, type WireRecord } from "@jukpo/core/record";
import type { AttachmentFile, Store } from "../store";
import { sendCheckpoints } from "./checkpoint";
import type { SyncHttp } from "./http";
import { loadSpaceKeys, type SyncAccountContext } from "./keys";
import type { PullSpaceFn } from "./puller";

export const PUSH_DEBOUNCE_MS = 250;

/** Rotations a push follows before giving up for this run; each re-seals the outbox under the newest key (N12). */
const maxKeyRetries = 3;

export type PushResult =
  | { ok: true; pushed: number; checkpointsSent: number }
  | { ok: false; refusal?: RefusalCode; status: number; waiting?: true };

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
      try {
        let totalPushed = 0;
        let totalCheckpoints = 0;
        for (;;) {
          if (isCancelled()) {
            return { ok: false, status: 0 };
          }
          dirty.delete(key);
          const result = await drainOutbox(store, http, account, spaceId, callbacks);
          if (isCancelled()) {
            return { ok: false, status: 0 };
          }
          if (!result.ok) return result;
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

async function drainOutbox(
  store: Store,
  http: SyncHttp,
  account: SyncAccountContext,
  spaceId: string,
  callbacks: PusherCallbacks,
): Promise<PushResult> {
  const { pullSpace: pull, onSpaceUpdated, onPushed, onNoteUpdated, onAttachmentsRemoved, onRefused } = callbacks;
  // Edits the Server refused, or a Space it holds, wait for the User or Undo rather than being sent again.
  const hold = await store.spaces.getForAccount(account.accountId, spaceId);
  if (hold === undefined || hold.access !== "live" || hold.refusal !== null) {
    return { ok: true, pushed: 0, checkpointsSent: 0 };
  }
  const pullOptions = {
    onNoteUpdated: (noteId: string, update: Uint8Array) => onNoteUpdated?.(account.accountId, spaceId, noteId, update),
    ...(onAttachmentsRemoved ? { onAttachmentsRemoved } : {}),
  };
  let totalPushed = 0;
  let totalCheckpoints = 0;
  let keyRetries = 0;
  let retriedErased = false;

  for (;;) {
    const pending = await store.outbox.listSendable(account.accountId, spaceId);
    if (pending.length === 0) {
      if ((await store.outbox.countPending(account.accountId, spaceId)) > 0) {
        return { ok: false, status: 0, waiting: true };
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

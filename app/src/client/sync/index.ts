// Shared decomposed sync engine coordinating /events, debounced outbox pushing, paginated pulling, checkpoints, and bootstrap.
import type { SpaceEvent } from "@jukpo/core";
import type { HttpClient } from "../ports";
import type { Store } from "../store";
import { bootstrapPersonalSpace, uploadLocalSpace } from "./bootstrap";
import { createEventsFollower, type EventsFollower } from "./events-follower";
import { createSyncHttp } from "./http";
import type { SyncAccountContext } from "./keys";
import { pullSpace } from "./puller";
import { createOutboxPusher, type PushResult } from "./pusher";

export type SyncEngineOptions = {
  store: Store;
  fetch: HttpClient;
  now?: () => number;
  onSpaceUpdated?: (accountId: string, spaceId: string) => void;
  /** Receives Server updates for one Note after they are stored, so open editors can merge them live. */
  onNoteUpdated?: (accountId: string, spaceId: string, noteId: string, update: Uint8Array) => void;
  onError?: (accountId: string, error: unknown) => void;
};

export type SyncEngine = {
  follow(account: SyncAccountContext): Promise<void>;
  syncNow(accountId: string): Promise<void>;
  notifyLocalEdit(accountId: string, spaceId: string): void;
  flushSpace(accountId: string, spaceId: string): Promise<PushResult>;
  stop(accountId: string): void;
  stopAll(): void;
};

type FollowedAccount = {
  context: SyncAccountContext;
  follower: EventsFollower;
  queue: Promise<void>;
  stopped: boolean;
  needsInitialSync: boolean;
};

export function createSyncEngine({
  store,
  fetch,
  now = () => Date.now(),
  onSpaceUpdated,
  onNoteUpdated,
  onError,
}: SyncEngineOptions): SyncEngine {
  const http = createSyncHttp(fetch);
  const pusher = createOutboxPusher(store, http, {
    onSpaceUpdated: (accountId, spaceId) => {
      const current = accounts.get(accountId);
      if (current && !current.stopped) onSpaceUpdated?.(accountId, spaceId);
    },
    onNoteUpdated: (accountId, spaceId, noteId, update) => {
      const current = accounts.get(accountId);
      if (current && !current.stopped) onNoteUpdated?.(accountId, spaceId, noteId, update);
    },
    onError: (accountId, _spaceId, error) => {
      const current = accounts.get(accountId);
      if (current && !current.stopped) onError?.(accountId, error);
    },
  });
  const accounts = new Map<string, FollowedAccount>();

  const pullFor = (entry: FollowedAccount, spaceId: string) =>
    pullSpace(store, http, entry.context, spaceId, {
      shouldStop: () => entry.stopped,
      onNoteUpdated: (noteId, update) => {
        if (!entry.stopped) onNoteUpdated?.(entry.context.accountId, spaceId, noteId, update);
      },
    });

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
        const pulled = await pullFor(entry, remote.id);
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
      const pulled = await pullFor(entry, event.space);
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
        onConnect: () =>
          void enqueueAccount(entry, () => (entry.needsInitialSync ? syncAccount(entry) : Promise.resolve())),
        onReconnect: () => void enqueueAccount(entry, () => syncAccount(entry)),
        onFatalRefusal: (refusal) => onError?.(account.accountId, new Error(`Events stream refused: ${refusal}`)),
      });
      const entry: FollowedAccount = {
        context: account,
        follower,
        queue: Promise.resolve(),
        stopped: false,
        needsInitialSync: true,
      };
      accounts.set(account.accountId, entry);
      // Subscribe before the initial snapshot so events emitted during catch-up queue behind syncAccount.
      entry.follower.start();
      await enqueueAccount(entry, () => syncAccount(entry));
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

    stop(accountId) {
      const entry = accounts.get(accountId);
      if (!entry) return;
      entry.stopped = true;
      entry.follower.stop();
      pusher.cancelAccount(accountId);
      accounts.delete(accountId);
    },

    stopAll() {
      for (const accountId of [...accounts.keys()]) {
        this.stop(accountId);
      }
      pusher.cancelAll();
    },
  };
}

export type { SyncAccountContext } from "./keys";
export { PUSH_DEBOUNCE_MS, type PushResult } from "./pusher";

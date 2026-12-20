// Ref-counted cache sharing one live NoteDoc per open Note and Account: saves local edits in order, retries saves
// that fail for a passing reason until they land, merges remote updates in, and saves a Version as a Page closes.
import { mergeDocumentUpdates, NoteDoc } from "@jukpo/core/note-doc";
import { spaceRefusalMessages, type NotesBridge, type VersionsBridge } from "../bridge";

/** One holder's claim on a shared NoteDoc; call `release` once when the holder closes. */
export type OpenNote = {
  readonly doc: NoteDoc;
  release(): void;
};

export type OpenNotes = {
  /** Resolves undefined when the Page is missing or erased; concurrent holders share one NoteDoc per Account. */
  acquire(accountId: string, spaceId: string, noteId: string): Promise<OpenNote | undefined>;
  /** Merges an update the store already holds into every open NoteDoc of the Note. */
  applyRemoteUpdate(spaceId: string, noteId: string, update: Uint8Array): void;
  /**
   * Resolves once every local edit made so far is saved, refused for good, or still failing after `retryBudgetMs`
   * (default 0: one fresh attempt), without forcing a Version snapshot.
   */
  flushAll(options?: { retryBudgetMs?: number }): Promise<void>;
  /** Flushes all pending edits as `flushAll` does, then flushes Versions for every open or edited Page on close. */
  flushForClose(options?: { retryBudgetMs?: number }): Promise<void>;
  /** Saves queued local edits for one Page, throwing if they fail so Save/Restore never read stale data. */
  flushNote(accountId: string, spaceId: string, noteId: string): Promise<void>;
  /**
   * Closes every holder's open NoteDocs for `spaceId` and drops `accountId`'s unsaved edits, as after dropping
   * refused edits (N13), so the next acquire opens the Server's state without losing another Account's queued saves.
   */
  evictSpace(accountId: string, spaceId: string): void;
  /** Closes every NoteDoc, refuses later acquires, and resolves as `flushAll` does. */
  dispose(): Promise<void>;
};

type NoteRef = { accountId: string; spaceId: string; noteId: string };
type NoteId = Pick<NoteRef, "spaceId" | "noteId">;

type EntryState =
  | { kind: "loading"; pendingRemote: Uint8Array[]; opened: Promise<NoteDoc | undefined> }
  | { kind: "ready"; doc: NoteDoc; stopSaving: () => void }
  | { kind: "disposed" };

type Entry = NoteRef & {
  key: string;
  holders: number;
  state: EntryState;
};

type SaveQueue = NoteRef & {
  unsaved: Uint8Array[];
  running: Promise<void> | undefined;
  retry: ReturnType<typeof setTimeout> | undefined;
  failures: number;
  lastError: string | undefined;
};

const firstRetryMs = 500;
const longestRetryMs = 30_000;
const flushRetryMs = 150;
// Refusals that cannot clear on their own; Lease locks and Held Spaces stay queued because unlocking or undoing the
// deletion can let the edit land later.
const permanentSaveRefusals = [
  "no longer exists",
  spaceRefusalMessages.notSignedIn,
  spaceRefusalMessages.noAccess,
  spaceRefusalMessages.refusedEdits,
  spaceRefusalMessages.noPermission,
].map((message) => message.toLowerCase());

export function createOpenNotes(
  notes: Pick<NotesBridge, "load" | "saveUpdate">,
  versions: Pick<VersionsBridge, "flush">,
  onSaveError: (error: unknown) => void,
  onLocalEdit?: (ref: NoteRef) => void,
): OpenNotes {
  const entries = new Map<string, Entry>();
  const queues = new Map<string, SaveQueue>();
  const pendingVersionFlush = new Set<string>();
  let closed = false;

  function queueSave(ref: NoteRef, delta: Uint8Array): void {
    const key = keyOf(ref);
    let queue = queues.get(key);
    if (queue === undefined) {
      queue = { ...pickRef(ref), unsaved: [], running: undefined, retry: undefined, failures: 0, lastError: undefined };
      queues.set(key, queue);
    }
    queue.unsaved.push(delta);
    onLocalEdit?.(pickRef(ref));
    void save(key, queue);
  }

  function save(key: string, queue: SaveQueue): Promise<void> {
    if (queue.running !== undefined) return queue.running;
    clearTimeout(queue.retry);
    queue.retry = undefined;
    if (queue.unsaved.length === 0) {
      queues.delete(key);
      return Promise.resolve();
    }
    queue.running = drain(key, queue);
    return queue.running;
  }

  async function drain(key: string, queue: SaveQueue): Promise<void> {
    try {
      while (queue.unsaved.length > 0) {
        const sent = queue.unsaved.length;
        try {
          await notes.saveUpdate(queue.accountId, queue.spaceId, queue.noteId, mergeDocumentUpdates(queue.unsaved));
          queue.unsaved.splice(0, sent);
          queue.failures = 0;
          queue.lastError = undefined;
        } catch (error: unknown) {
          const message = errorMessage(error);
          const permanent = isPermanentSaveError(message);
          queue.unsaved = permanent || queue.unsaved.length === 0 ? [] : [mergeDocumentUpdates(queue.unsaved)];
          queue.failures++;
          if (permanent || (queue.unsaved.length > 0 && message !== queue.lastError)) {
            queue.lastError = message;
            onSaveError(error);
          }
          return;
        }
      }
    } finally {
      queue.running = undefined;
      if (queue.unsaved.length === 0) {
        queues.delete(key);
        if (pendingVersionFlush.delete(key)) {
          void versions.flush(queue.accountId, queue.spaceId, queue.noteId).catch(() => undefined);
        }
      } else if (!closed) {
        const delay = Math.min(firstRetryMs * 2 ** (queue.failures - 1), longestRetryMs);
        queue.retry = setTimeout(() => void save(key, queue), delay);
      }
    }
  }

  function queuesOf(ref: NoteId): [string, SaveQueue][] {
    return [...queues].filter(([, queue]) => queue.spaceId === ref.spaceId && queue.noteId === ref.noteId);
  }

  function deliver(ref: NoteId, update: Uint8Array, from?: Entry): void {
    for (const entry of entries.values()) {
      if (entry === from || entry.spaceId !== ref.spaceId || entry.noteId !== ref.noteId) continue;
      if (entry.state.kind === "loading") entry.state.pendingRemote.push(update);
      else if (entry.state.kind === "ready") entry.state.doc.apply(update);
    }
  }

  async function open(entry: Entry, pendingRemote: Uint8Array[]): Promise<NoteDoc | undefined> {
    try {
      await Promise.all(queuesOf(entry).map(([, queue]) => queue.running));
      const unsavedBeforeLoad = queuesOf(entry).flatMap(([, queue]) => queue.unsaved);
      const snapshot = await notes.load(entry.spaceId, entry.noteId);
      if (entry.state.kind !== "loading") return undefined;
      if (snapshot === undefined) {
        evict(entry);
        return undefined;
      }
      const doc = new NoteDoc(snapshot.state);
      for (const update of pendingRemote) doc.apply(update);
      for (const update of unsavedBeforeLoad) doc.apply(update);
      for (const [key, queue] of queuesOf(entry)) {
        for (const update of queue.unsaved) doc.apply(update);
        void save(key, queue);
      }
      const stopSaving = doc.onEdit((delta) => {
        queueSave(entry, delta);
        deliver(entry, delta, entry);
      });
      entry.state = { kind: "ready", doc, stopSaving };
      return doc;
    } catch (error: unknown) {
      evict(entry);
      throw error;
    }
  }

  /** Saves the closed Page's Version once its queued edits land, waiting across retries if a save failed. */
  async function flushVersion(ref: NoteRef): Promise<void> {
    const key = keyOf(ref);
    const queue = queues.get(key);
    if (queue !== undefined) await queue.running;
    const remaining = queues.get(key);
    if (remaining !== undefined && remaining.unsaved.length > 0) {
      pendingVersionFlush.add(key);
      return;
    }
    pendingVersionFlush.delete(key);
    await versions.flush(ref.accountId, ref.spaceId, ref.noteId).catch(() => undefined);
  }

  function evict(entry: Entry): void {
    if (entry.state.kind === "ready") {
      entry.state.stopSaving();
      entry.state.doc.destroy();
    }
    entry.state = { kind: "disposed" };
    if (entries.get(entry.key) === entry) entries.delete(entry.key);
  }

  function entryFor(ref: NoteRef): Entry {
    const key = keyOf(ref);
    const existing = entries.get(key);
    if (existing !== undefined) return existing;
    const pendingRemote: Uint8Array[] = [];
    const entry: Entry = {
      ...pickRef(ref),
      key,
      holders: 0,
      state: { kind: "loading", pendingRemote, opened: Promise.resolve(undefined) },
    };
    entries.set(key, entry);
    entry.state = { kind: "loading", pendingRemote, opened: open(entry, pendingRemote) };
    return entry;
  }

  async function flushAll({ retryBudgetMs = 0 }: { retryBudgetMs?: number } = {}): Promise<void> {
    const deadline = Date.now() + retryBudgetMs;
    await Promise.all(
      [...queues].map(async ([key, queue]) => {
        await queue.running;
        while (queue.unsaved.length > 0) {
          await save(key, queue);
          if (queue.unsaved.length === 0 || Date.now() + flushRetryMs > deadline) return;
          await new Promise((resolve) => setTimeout(resolve, flushRetryMs));
        }
      }),
    );
  }

  async function flushForClose(options?: { retryBudgetMs?: number }): Promise<void> {
    const refs = new Map<string, NoteRef>();
    for (const [key, entry] of entries) refs.set(key, pickRef(entry));
    for (const [key, queue] of queues) refs.set(key, pickRef(queue));
    await flushAll(options);
    await Promise.all(
      [...refs.values()].map((ref) => versions.flush(ref.accountId, ref.spaceId, ref.noteId).catch(() => undefined)),
    );
  }

  async function flushNote(accountId: string, spaceId: string, noteId: string): Promise<void> {
    const key = keyOf({ accountId, spaceId, noteId });
    const queue = queues.get(key);
    if (queue === undefined) return;
    await queue.running;
    if (queue.unsaved.length > 0) await save(key, queue);
    const remaining = queues.get(key);
    if (remaining !== undefined && remaining.unsaved.length > 0) {
      throw new Error(remaining.lastError ?? "Couldn't save your latest edits.");
    }
  }

  return {
    async acquire(accountId, spaceId, noteId) {
      if (closed) throw new Error("This workspace has closed its pages.");
      const ref = { accountId, spaceId, noteId };
      pendingVersionFlush.delete(keyOf(ref));
      const entry = entryFor(ref);
      entry.holders++;
      const doc = entry.state.kind === "ready" ? entry.state.doc : await openedDoc(entry);
      if (doc === undefined || entry.state.kind !== "ready") {
        entry.holders--;
        return undefined;
      }
      let released = false;
      return {
        doc,
        release() {
          if (released) return;
          released = true;
          entry.holders--;
          if (entry.holders > 0) return;
          evict(entry);
          void flushVersion(entry);
        },
      };
    },

    applyRemoteUpdate(spaceId, noteId, update) {
      deliver({ spaceId, noteId }, update);
    },

    flushAll,
    flushForClose,
    flushNote,

    evictSpace(accountId, spaceId) {
      for (const entry of [...entries.values()]) {
        if (entry.spaceId === spaceId) evict(entry);
      }
      for (const [key, queue] of [...queues]) {
        if (queue.accountId !== accountId || queue.spaceId !== spaceId) continue;
        clearTimeout(queue.retry);
        queue.retry = undefined;
        queue.unsaved = [];
        if (queue.running === undefined) queues.delete(key);
      }
      for (const key of [...pendingVersionFlush]) {
        if (key.includes(`"${accountId}","${spaceId}"`)) pendingVersionFlush.delete(key);
      }
    },

    async dispose() {
      closed = true;
      for (const entry of [...entries.values()]) evict(entry);
      await flushAll();
    },
  };
}

function keyOf(ref: NoteRef): string {
  return JSON.stringify([ref.accountId, ref.spaceId, ref.noteId]);
}

function pickRef({ accountId, spaceId, noteId }: NoteRef): NoteRef {
  return { accountId, spaceId, noteId };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isPermanentSaveError(message: string): boolean {
  const lowered = message.toLowerCase();
  return permanentSaveRefusals.some((refusal) => lowered.includes(refusal));
}

function openedDoc(entry: Entry): Promise<NoteDoc | undefined> {
  return entry.state.kind === "loading" ? entry.state.opened : Promise.resolve(undefined);
}

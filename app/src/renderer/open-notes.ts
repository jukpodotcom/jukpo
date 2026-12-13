// Ref-counted cache sharing one live NoteDoc per open Note and Account: saves local edits in order, retries failed
// saves until they land, and merges remote updates in.
import { mergeDocumentUpdates, NoteDoc } from "@jukpo/core/note-doc";
import type { WorkspaceBridge } from "../bridge";

/** One holder's claim on a shared NoteDoc; call `release` once when the holder closes. */
export type OpenNote = {
  readonly doc: NoteDoc;
  release(): void;
};

export type OpenNotes = {
  /** Resolves undefined when the Note does not exist or was erased; concurrent holders share one NoteDoc per Account. */
  acquire(accountId: string, spaceId: string, noteId: string): Promise<OpenNote | undefined>;
  /** Merges an update the store already holds into every open NoteDoc of the Note. */
  applyRemoteUpdate(spaceId: string, noteId: string, update: Uint8Array): void;
  /** Resolves once every local edit made so far is saved, or has failed one more fresh attempt to save. */
  flushAll(): Promise<void>;
  /** Closes every NoteDoc, refuses later acquires, and resolves as `flushAll` does. */
  dispose(): Promise<void>;
};

type NoteBridge = Pick<WorkspaceBridge, "loadNote" | "saveNoteUpdate">;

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

// Outlives its Entry so a Note reopened right after closing waits for in-flight saves and replays failed ones.
type SaveQueue = NoteRef & {
  /** Every local edit not yet stored, including the one in flight; a later Yjs update depends on all earlier ones. */
  unsaved: Uint8Array[];
  running: Promise<void> | undefined;
  retry: ReturnType<typeof setTimeout> | undefined;
  failures: number;
};

const firstRetryMs = 500;
const longestRetryMs = 30_000;

export function createOpenNotes(workspace: NoteBridge, onSaveError: (error: unknown) => void): OpenNotes {
  const entries = new Map<string, Entry>();
  const queues = new Map<string, SaveQueue>();
  let closed = false;

  function queueSave(ref: NoteRef, delta: Uint8Array): void {
    const key = keyOf(ref);
    let queue = queues.get(key);
    if (queue === undefined) {
      queue = { ...pickRef(ref), unsaved: [], running: undefined, retry: undefined, failures: 0 };
      queues.set(key, queue);
    }
    queue.unsaved.push(delta);
    void save(key, queue);
  }

  function save(key: string, queue: SaveQueue): Promise<void> {
    if (queue.running !== undefined) return queue.running;
    clearTimeout(queue.retry);
    queue.retry = undefined;
    queue.running = drain(queue).finally(() => {
      queue.running = undefined;
      if (queue.unsaved.length === 0) {
        queues.delete(key);
      } else if (!closed) {
        const delay = Math.min(firstRetryMs * 2 ** (queue.failures - 1), longestRetryMs);
        queue.retry = setTimeout(() => void save(key, queue), delay);
      }
    });
    return queue.running;
  }

  async function drain(queue: SaveQueue): Promise<void> {
    while (queue.unsaved.length > 0) {
      const sent = queue.unsaved.length;
      try {
        await workspace.saveNoteUpdate(
          queue.accountId,
          queue.spaceId,
          queue.noteId,
          mergeDocumentUpdates(queue.unsaved),
        );
        queue.unsaved.splice(0, sent);
        queue.failures = 0;
      } catch (error: unknown) {
        queue.unsaved = [mergeDocumentUpdates(queue.unsaved)];
        queue.failures++;
        onSaveError(error);
        return;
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
      const snapshot = await workspace.loadNote(entry.spaceId, entry.noteId);
      if (entry.state.kind !== "loading") return undefined;
      if (snapshot === undefined) {
        evict(entry);
        return undefined;
      }
      const doc = new NoteDoc(snapshot.state);
      for (const update of pendingRemote) doc.apply(update);
      // The snapshot lacks edits whose save failed; showing them keeps the next edit from typing them in twice.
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

  async function flushAll(): Promise<void> {
    // One fresh attempt per failed queue, so a save that keeps failing cannot hold up closing.
    await Promise.all(
      [...queues].map(async ([key, queue]) => {
        await queue.running;
        if (queue.unsaved.length > 0) await save(key, queue);
      }),
    );
  }

  return {
    async acquire(accountId, spaceId, noteId) {
      if (closed) throw new Error("This workspace has closed its notes.");
      const entry = entryFor({ accountId, spaceId, noteId });
      // Counted before loading resolves so another holder's release cannot close the NoteDoc this one awaits.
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
          if (entry.holders === 0) evict(entry);
        },
      };
    },

    applyRemoteUpdate(spaceId, noteId, update) {
      deliver({ spaceId, noteId }, update);
    },

    flushAll,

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

function openedDoc(entry: Entry): Promise<NoteDoc | undefined> {
  return entry.state.kind === "loading" ? entry.state.opened : Promise.resolve(undefined);
}

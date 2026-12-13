// Ref-counted cache sharing one live NoteDoc per open Note: saves local edits in order and merges remote updates in.
import { mergeDocumentUpdates, NoteDoc } from "@jukpo/core/note-doc";
import type { WorkspaceBridge } from "../bridge";

/** One holder's claim on a shared NoteDoc; call `release` once when the holder closes. */
export type OpenNote = {
  readonly doc: NoteDoc;
  release(): void;
};

export type OpenNotes = {
  /** Resolves undefined when the Note does not exist or was erased; concurrent holders share one NoteDoc. */
  acquire(accountId: string, spaceId: string, noteId: string): Promise<OpenNote | undefined>;
  /** Merges an update the store already holds into the Note's NoteDoc, if it is open. */
  applyRemoteUpdate(spaceId: string, noteId: string, update: Uint8Array): void;
  /** Resolves once every local edit made so far has been saved. */
  flushAll(): Promise<void>;
  /** Closes every NoteDoc, refuses later acquires, and resolves once pending edits are saved. */
  dispose(): Promise<void>;
};

type NoteBridge = Pick<WorkspaceBridge, "loadNote" | "saveNoteUpdate">;

type EntryState =
  | { kind: "loading"; pendingRemote: Uint8Array[]; opened: Promise<NoteDoc | undefined> }
  | { kind: "ready"; doc: NoteDoc; stopSaving: () => void }
  | { kind: "disposed" };

type Entry = {
  key: string;
  accountId: string;
  spaceId: string;
  noteId: string;
  holders: number;
  state: EntryState;
};

// Outlives its Entry so a Note reopened right after closing loads only once its last edits are stored.
type SaveQueue = {
  queued: Uint8Array[];
  drained: Promise<void>;
};

export function createOpenNotes(workspace: NoteBridge, onSaveError: (error: unknown) => void): OpenNotes {
  const entries = new Map<string, Entry>();
  const saves = new Map<string, SaveQueue>();
  const unsaved = new Map<string, Uint8Array>();
  let closed = false;

  function queueSave(entry: Entry, delta: Uint8Array): void {
    const pending = saves.get(entry.key);
    if (pending !== undefined) {
      pending.queued.push(delta);
      return;
    }
    // A later Yjs update depends on every earlier one from the same NoteDoc, so a failed save is resent, never dropped.
    const failed = unsaved.get(entry.key);
    unsaved.delete(entry.key);
    const queue: SaveQueue = { queued: failed === undefined ? [delta] : [failed, delta], drained: Promise.resolve() };
    saves.set(entry.key, queue);
    queue.drained = (async () => {
      while (queue.queued.length > 0) {
        const update = mergeDocumentUpdates(queue.queued);
        queue.queued = [];
        try {
          await workspace.saveNoteUpdate(entry.accountId, entry.spaceId, entry.noteId, update);
        } catch (error: unknown) {
          unsaved.set(entry.key, mergeDocumentUpdates([update, ...queue.queued]));
          queue.queued = [];
          onSaveError(error);
        }
      }
      saves.delete(entry.key);
    })();
  }

  async function open(entry: Entry, pendingRemote: Uint8Array[]): Promise<NoteDoc | undefined> {
    try {
      await saves.get(entry.key)?.drained;
      const snapshot = await workspace.loadNote(entry.spaceId, entry.noteId);
      if (entry.state.kind !== "loading") return undefined;
      if (snapshot === undefined) {
        evict(entry);
        return undefined;
      }
      const doc = new NoteDoc(snapshot.state);
      for (const update of pendingRemote) doc.apply(update);
      const stopSaving = doc.onEdit((delta) => queueSave(entry, delta));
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

  function entryFor(accountId: string, spaceId: string, noteId: string): Entry {
    const key = `${spaceId}:${noteId}`;
    const existing = entries.get(key);
    if (existing !== undefined) return existing;
    const pendingRemote: Uint8Array[] = [];
    const entry: Entry = {
      key,
      accountId,
      spaceId,
      noteId,
      holders: 0,
      state: { kind: "loading", pendingRemote, opened: Promise.resolve(undefined) },
    };
    entries.set(key, entry);
    entry.state = { kind: "loading", pendingRemote, opened: open(entry, pendingRemote) };
    return entry;
  }

  async function flushAll(): Promise<void> {
    while (saves.size > 0) {
      await Promise.all([...saves.values()].map((queue) => queue.drained));
    }
  }

  return {
    async acquire(accountId, spaceId, noteId) {
      if (closed) throw new Error("This workspace has closed its notes.");
      const entry = entryFor(accountId, spaceId, noteId);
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
      const entry = entries.get(`${spaceId}:${noteId}`);
      if (entry?.state.kind === "loading") entry.state.pendingRemote.push(update);
      else if (entry?.state.kind === "ready") entry.state.doc.apply(update);
    },

    flushAll,

    async dispose() {
      closed = true;
      for (const entry of [...entries.values()]) evict(entry);
      await flushAll();
    },
  };
}

function openedDoc(entry: Entry): Promise<NoteDoc | undefined> {
  return entry.state.kind === "loading" ? entry.state.opened : Promise.resolve(undefined);
}

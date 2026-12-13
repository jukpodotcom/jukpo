// Ref-counted cache of open Notes: one live NoteDoc and one title-plus-body undo history per Note.
// Hides loading, in-order saving through the Bridge, remote merging, and deferred teardown behind acquire/release.
import { mergeDocumentUpdates, NoteDoc } from "@jukpo/core/note-doc";
import { defaultDeleteFilter, defaultProtectedNodes, ySyncPluginKey } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import type { WorkspaceBridge } from "../bridge";

export type NoteBridge = Pick<WorkspaceBridge, "loadNote" | "editNote">;

export type OpenNoteState =
  | { kind: "loading" }
  | { kind: "ready"; doc: NoteDoc; undoManager: Y.UndoManager; saving: boolean }
  | { kind: "error"; message: string };

/** One holder's claim on an open Note; the Note stays loaded until every lease is released. */
export type OpenNoteLease = {
  getState(): OpenNoteState;
  subscribe(listener: (state: OpenNoteState) => void): () => void;
  /** Idempotent; unsaved edits still reach the Bridge before the Note is closed. */
  release(): void;
};

export type OpenNotes = {
  acquire(accountId: string, spaceId: string, noteId: string): OpenNoteLease;
  /** Merges a Server update into the Note if it is open; updates that arrive while loading are kept for later. */
  applyRemote(spaceId: string, noteId: string, update: Uint8Array): void;
  /** The current title of a loaded Note, or undefined when the Note is not open here. */
  liveTitle(spaceId: string, noteId: string): string | undefined;
  /** Fires whenever any live title changes, appears, or goes away. */
  onTitleChange(listener: () => void): () => void;
  /** Releases every lease; Notes close once their pending saves finish. */
  destroy(): void;
};

type EntryState =
  | { kind: "loading"; bufferedRemote: Uint8Array[] }
  | { kind: "ready"; doc: NoteDoc; undoManager: Y.UndoManager; stop: () => void }
  | { kind: "error"; message: string };

type PendingDelta = {
  accountId: string;
  delta: Uint8Array;
};

type Entry = {
  key: string;
  accountId: string;
  spaceId: string;
  noteId: string;
  state: EntryState;
  visible: OpenNoteState;
  refCount: number;
  listeners: Set<(state: OpenNoteState) => void>;
  pending: PendingDelta[];
  saving: boolean;
};

const loading: OpenNoteState = { kind: "loading" };
const keyOf = (spaceId: string, noteId: string): string => `${spaceId}\n${noteId}`;

export function createOpenNotes(
  bridge: NoteBridge,
  { onSaveError }: { onSaveError?: (error: unknown) => void } = {},
): OpenNotes {
  const entries = new Map<string, Entry>();
  const titleListeners = new Set<() => void>();
  let closed = false;

  const notifyTitles = (): void => {
    for (const listener of titleListeners) listener();
  };

  function notifyState(entry: Entry): void {
    for (const listener of entry.listeners) listener(entry.visible);
  }

  function setState(entry: Entry, state: Exclude<EntryState, { kind: "loading" }>): void {
    entry.state = state;
    entry.visible =
      state.kind === "ready"
        ? { kind: "ready", doc: state.doc, undoManager: state.undoManager, saving: entry.saving }
        : state;
    notifyState(entry);
  }

  function setSaving(entry: Entry, saving: boolean): void {
    if (entry.saving === saving) return;
    entry.saving = saving;
    if (entry.state.kind === "ready") {
      entry.visible = { kind: "ready", doc: entry.state.doc, undoManager: entry.state.undoManager, saving };
      notifyState(entry);
    }
  }

  async function load(entry: Entry): Promise<void> {
    try {
      const snapshot = await bridge.loadNote(entry.spaceId, entry.noteId);
      if (entries.get(entry.key) !== entry || entry.state.kind !== "loading") return;
      const doc = new NoteDoc(snapshot.state);
      let undoManager: Y.UndoManager | undefined;
      try {
        for (const update of entry.state.bufferedRemote) doc.apply(update);
        // Track only this device's edits (title input and the editor binding) so undo never reverts a collaborator.
        undoManager = new Y.UndoManager([doc.titleText, doc.body], {
          trackedOrigins: new Set([null, ySyncPluginKey]),
          deleteFilter: (item) => defaultDeleteFilter(item, defaultProtectedNodes),
          captureTransaction: (transaction) => transaction.meta.get("addToHistory") !== false,
        });
        const stopEdits = doc.onEdit((delta) => queueSave(entry, delta));
        const titleObserver = (): void => notifyTitles();
        doc.titleText.observe(titleObserver);
        const stop = (): void => {
          stopEdits();
          doc.titleText.unobserve(titleObserver);
        };
        setState(entry, { kind: "ready", doc, undoManager, stop });
        notifyTitles();
      } catch (error: unknown) {
        undoManager?.destroy();
        doc.destroy();
        throw error;
      }
    } catch (error: unknown) {
      if (entries.get(entry.key) !== entry) return;
      setState(entry, { kind: "error", message: error instanceof Error ? error.message : String(error) });
    }
  }

  function queueSave(entry: Entry, delta: Uint8Array): void {
    entry.pending.push({ accountId: entry.accountId, delta });
    if (!entry.saving) void drain(entry);
  }

  async function drain(entry: Entry): Promise<void> {
    setSaving(entry, true);
    try {
      while (entry.pending.length > 0) {
        const first = entry.pending[0];
        if (first === undefined) break;
        const batchAccountId = first.accountId;
        let count = 1;
        while (count < entry.pending.length && entry.pending[count]?.accountId === batchAccountId) count++;
        const batch = entry.pending.splice(0, count);
        const delta = mergeDocumentUpdates(batch.map((item) => item.delta));
        try {
          await bridge.editNote(batchAccountId, entry.spaceId, entry.noteId, delta);
        } catch (error: unknown) {
          onSaveError?.(error);
          // While the Note is still open, retry the failed delta together with the next edit.
          if (entry.refCount > 0) entry.pending.unshift({ accountId: batchAccountId, delta });
          return;
        }
      }
    } finally {
      setSaving(entry, false);
      closeIfUnused(entry);
    }
  }

  function closeIfUnused(entry: Entry): void {
    if (entry.refCount > 0 || entry.saving || entries.get(entry.key) !== entry) return;
    if (entry.pending.length > 0) {
      void drain(entry);
      return;
    }
    entries.delete(entry.key);
    entry.listeners.clear();
    if (entry.state.kind === "ready") {
      entry.state.stop();
      entry.state.undoManager.destroy();
      entry.state.doc.destroy();
      notifyTitles();
    }
  }

  return {
    acquire(accountId, spaceId, noteId) {
      if (closed) throw new Error("Open notes are closed.");
      const key = keyOf(spaceId, noteId);
      let entry = entries.get(key);
      if (entry === undefined) {
        entry = {
          key,
          accountId,
          spaceId,
          noteId,
          state: { kind: "loading", bufferedRemote: [] },
          visible: loading,
          refCount: 0,
          listeners: new Set(),
          pending: [],
          saving: false,
        };
        entries.set(key, entry);
        void load(entry);
      } else {
        entry.accountId = accountId;
      }
      entry.refCount++;
      const held = entry;
      const own = new Set<(state: OpenNoteState) => void>();
      let released = false;
      return {
        getState: () => held.visible,
        subscribe(listener) {
          if (released) return () => {};
          own.add(listener);
          held.listeners.add(listener);
          return () => {
            own.delete(listener);
            held.listeners.delete(listener);
          };
        },
        release() {
          if (released) return;
          released = true;
          for (const listener of own) held.listeners.delete(listener);
          own.clear();
          if (held.refCount > 0) {
            held.refCount--;
            closeIfUnused(held);
          }
        },
      };
    },

    applyRemote(spaceId, noteId, update) {
      const entry = entries.get(keyOf(spaceId, noteId));
      if (entry?.state.kind === "loading") entry.state.bufferedRemote.push(update);
      else if (entry?.state.kind === "ready") entry.state.doc.apply(update);
    },

    liveTitle(spaceId, noteId) {
      const state = entries.get(keyOf(spaceId, noteId))?.state;
      return state?.kind === "ready" ? state.doc.title : undefined;
    },

    onTitleChange(listener) {
      titleListeners.add(listener);
      return () => titleListeners.delete(listener);
    },

    destroy() {
      closed = true;
      titleListeners.clear();
      for (const entry of [...entries.values()]) {
        entry.refCount = 0;
        entry.listeners.clear();
        closeIfUnused(entry);
      }
    },
  };
}

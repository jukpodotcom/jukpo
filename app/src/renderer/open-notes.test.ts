import { emptyNoteState, mergeDocumentUpdates, NoteDoc } from "@jukpo/core/note-doc";
import { describe, expect, it, vi } from "vitest";
import type { NoteSnapshot } from "../bridge";
import { createOpenNotes } from "./open-notes";

type Save = { noteId: string; update: Uint8Array; done: PromiseWithResolvers<void>; stored: Promise<void> };

function fakeWorkspace(notes: Record<string, Uint8Array> = { n1: emptyNoteState }) {
  const states = new Map(Object.entries(notes));
  const saves: Save[] = [];
  let loadGate: Promise<void> = Promise.resolve();
  const loadNote = vi.fn(async (spaceId: string, noteId: string): Promise<NoteSnapshot | undefined> => {
    const state = states.get(noteId);
    await loadGate;
    if (state === undefined) return undefined;
    return { spaceId, id: noteId, title: "", state, updatedAt: 0 };
  });
  const saveNoteUpdate = vi.fn((_accountId: string, _spaceId: string, noteId: string, update: Uint8Array) => {
    const done = Promise.withResolvers<void>();
    const stored = done.promise.then(() => {
      states.set(noteId, mergeDocumentUpdates([states.get(noteId) ?? emptyNoteState, update]));
    });
    saves.push({ noteId, update, done, stored });
    return stored;
  });
  return {
    workspace: { loadNote, saveNoteUpdate },
    saves,
    stateOf: (noteId: string) => new NoteDoc(states.get(noteId) ?? emptyNoteState),
    holdLoads(): () => void {
      const gate = Promise.withResolvers<void>();
      loadGate = gate.promise;
      return () => gate.resolve();
    },
  };
}

function remoteEdit(edit: (doc: NoteDoc) => void, base: Uint8Array = emptyNoteState): Uint8Array {
  const doc = new NoteDoc(base);
  const deltas: Uint8Array[] = [];
  doc.onEdit((delta) => deltas.push(delta));
  edit(doc);
  doc.destroy();
  return mergeDocumentUpdates(deltas);
}

const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

describe("createOpenNotes", () => {
  it("shares one NoteDoc between concurrent holders of the same Note and loads it once", async () => {
    const fake = fakeWorkspace({ n1: emptyNoteState, n2: emptyNoteState });
    const notes = createOpenNotes(fake.workspace, () => {});

    const [first, second, other] = await Promise.all([
      notes.acquire("a1", "s1", "n1"),
      notes.acquire("a1", "s1", "n1"),
      notes.acquire("a1", "s1", "n2"),
    ]);

    expect(first?.doc).toBeDefined();
    expect(second?.doc).toBe(first?.doc);
    expect(other?.doc).not.toBe(first?.doc);
    expect(fake.workspace.loadNote).toHaveBeenCalledTimes(2);
    expect(await notes.acquire("a1", "s1", "missing")).toBeUndefined();
  });

  it("saves local edits in order, coalescing edits made while a save is in flight", async () => {
    const fake = fakeWorkspace();
    const notes = createOpenNotes(fake.workspace, () => {});
    const handle = await notes.acquire("a1", "s1", "n1");
    if (handle === undefined) throw new Error("Expected the Note to open");

    handle.doc.title = "Plan";
    expect(fake.saves).toHaveLength(1);
    handle.doc.title = "Planning";
    handle.doc.blocks = [paragraph("Steps")];
    expect(fake.saves).toHaveLength(1);

    fake.saves[0]?.done.resolve();
    await vi.waitFor(() => expect(fake.saves).toHaveLength(2));
    fake.saves[1]?.done.resolve();
    await notes.flushAll();

    expect(fake.workspace.saveNoteUpdate).toHaveBeenCalledTimes(2);
    expect(fake.workspace.saveNoteUpdate.mock.calls.every(([accountId]) => accountId === "a1")).toBe(true);
    const stored = fake.stateOf("n1");
    expect(stored.title).toBe("Planning");
    expect(stored.blocks).toEqual([paragraph("Steps")]);
  });

  it("buffers remote updates that arrive while the Note loads", async () => {
    const fake = fakeWorkspace();
    const notes = createOpenNotes(fake.workspace, () => {});
    const release = fake.holdLoads();

    const pending = notes.acquire("a1", "s1", "n1");
    notes.applyRemoteUpdate(
      "s1",
      "n1",
      remoteEdit((doc) => (doc.title = "From laptop")),
    );
    release();
    const handle = await pending;

    expect(handle?.doc.title).toBe("From laptop");
    await notes.flushAll();
    expect(fake.workspace.saveNoteUpdate).not.toHaveBeenCalled();
  });

  it("merges remote updates into an open Note without saving them back", async () => {
    const fake = fakeWorkspace();
    const notes = createOpenNotes(fake.workspace, () => {});
    const handle = await notes.acquire("a1", "s1", "n1");

    notes.applyRemoteUpdate(
      "s1",
      "n1",
      remoteEdit((doc) => (doc.blocks = [paragraph("Remote")])),
    );
    notes.applyRemoteUpdate(
      "s1",
      "closed-note",
      remoteEdit((doc) => (doc.title = "Ignored")),
    );

    expect(handle?.doc.blocks).toEqual([paragraph("Remote")]);
    await notes.flushAll();
    expect(fake.workspace.saveNoteUpdate).not.toHaveBeenCalled();
  });

  it("closes the NoteDoc on the last release and reopens it only after pending edits are saved", async () => {
    const fake = fakeWorkspace();
    const notes = createOpenNotes(fake.workspace, () => {});
    const first = await notes.acquire("a1", "s1", "n1");
    const second = await notes.acquire("a1", "s1", "n1");
    if (first === undefined || second === undefined) throw new Error("Expected the Note to open");

    first.release();
    first.release();
    first.doc.title = "Still open";
    expect(fake.saves).toHaveLength(1);

    second.release();
    first.doc.title = "After close";
    expect(fake.saves).toHaveLength(1);

    const reopening = notes.acquire("a1", "s1", "n1");
    await Promise.resolve();
    expect(fake.workspace.loadNote).toHaveBeenCalledTimes(1);
    fake.saves[0]?.done.resolve();
    const reopened = await reopening;

    expect(fake.workspace.loadNote).toHaveBeenCalledTimes(2);
    expect(reopened?.doc).not.toBe(first.doc);
    expect(reopened?.doc.title).toBe("Still open");
  });

  it("reports a failed save and resends its edits with the next one", async () => {
    const fake = fakeWorkspace();
    const errors: unknown[] = [];
    const notes = createOpenNotes(fake.workspace, (error) => errors.push(error));
    const handle = await notes.acquire("a1", "s1", "n1");
    if (handle === undefined) throw new Error("Expected the Note to open");

    handle.doc.title = "Retried";
    fake.saves[0]?.done.reject(new Error("offline"));
    await vi.waitFor(() => expect(errors).toEqual([new Error("offline")]));
    handle.doc.blocks = [paragraph("Kept")];
    expect(fake.saves).toHaveLength(2);
    fake.saves[1]?.done.resolve();
    await notes.flushAll();

    const stored = fake.stateOf("n1");
    expect(stored.title).toBe("Retried");
    expect(stored.blocks).toEqual([paragraph("Kept")]);
  });

  it("retries a failed save on its own without another edit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const fake = fakeWorkspace();
      const errors: unknown[] = [];
      const notes = createOpenNotes(fake.workspace, (error) => errors.push(error));
      const handle = await notes.acquire("a1", "s1", "n1");
      if (handle === undefined) throw new Error("Expected the Note to open");

      handle.doc.title = "Self-healing";
      fake.saves[0]?.done.reject(new Error("database is locked"));
      await vi.advanceTimersByTimeAsync(499);
      expect(fake.saves).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.saves).toHaveLength(2);
      fake.saves[1]?.done.resolve();
      await notes.flushAll();

      expect(errors).toEqual([new Error("database is locked")]);
      expect(fake.stateOf("n1").title).toBe("Self-healing");
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives each failed save one fresh attempt on flushAll and still resolves when it fails again", async () => {
    const fake = fakeWorkspace();
    const errors: unknown[] = [];
    const notes = createOpenNotes(fake.workspace, (error) => errors.push(error));
    const handle = await notes.acquire("a1", "s1", "n1");
    if (handle === undefined) throw new Error("Expected the Note to open");

    handle.doc.title = "Flushed";
    fake.saves[0]?.done.reject(new Error("locked"));
    const failing = notes.flushAll();
    await vi.waitFor(() => expect(fake.saves).toHaveLength(2));
    fake.saves[1]?.done.reject(new Error("still locked"));
    await failing;
    expect(errors).toEqual([new Error("locked"), new Error("still locked")]);

    const flushed = notes.flushAll();
    await vi.waitFor(() => expect(fake.saves).toHaveLength(3));
    fake.saves[2]?.done.resolve();
    await flushed;
    expect(fake.stateOf("n1").title).toBe("Flushed");
  });

  it("shows unsaved edits when the Note reopens after a failed save, so the next edit does not repeat them", async () => {
    const fake = fakeWorkspace();
    const errors: unknown[] = [];
    const notes = createOpenNotes(fake.workspace, (error) => errors.push(error));
    const first = await notes.acquire("a1", "s1", "n1");
    if (first === undefined) throw new Error("Expected the Note to open");

    first.doc.title = "Important";
    fake.saves[0]?.done.reject(new Error("offline"));
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    first.release();

    const reopened = await notes.acquire("a1", "s1", "n1");
    if (reopened === undefined) throw new Error("Expected the Note to reopen");
    expect(reopened.doc).not.toBe(first.doc);
    expect(reopened.doc.title).toBe("Important");
    expect(fake.saves).toHaveLength(2);

    reopened.doc.title = "Important notes";
    fake.saves[1]?.done.resolve();
    await vi.waitFor(() => expect(fake.saves).toHaveLength(3));
    fake.saves[2]?.done.resolve();
    await notes.flushAll();
    expect(fake.stateOf("n1").title).toBe("Important notes");
  });

  it("starts saving an edit made the moment the previous save lands, without waiting for a retry", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const fake = fakeWorkspace();
      const notes = createOpenNotes(fake.workspace, () => {});
      const handle = await notes.acquire("a1", "s1", "n1");
      if (handle === undefined) throw new Error("Expected the Note to open");

      handle.doc.title = "First";
      const firstSave = fake.saves[0];
      if (firstSave === undefined) throw new Error("Expected a save");
      const editedAfterSave = firstSave.stored.then(() => {
        handle.doc.title = "First and second";
      });
      firstSave.done.resolve();
      await editedAfterSave;

      expect(fake.saves).toHaveLength(2);
      fake.saves[1]?.done.resolve();
      await notes.flushAll();
      expect(fake.stateOf("n1").title).toBe("First and second");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops after one attempt when the save is refused for good", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const fake = fakeWorkspace();
      const errors: unknown[] = [];
      const notes = createOpenNotes(fake.workspace, (error) => errors.push(error));
      const handle = await notes.acquire("a1", "s1", "n1");
      if (handle === undefined) throw new Error("Expected the Note to open");

      handle.doc.title = "Orphaned";
      fake.saves[0]?.done.reject(new Error("Error invoking remote method: That page no longer exists."));
      await vi.advanceTimersByTimeAsync(60_000);
      await notes.flushAll({ retryBudgetMs: 2_000 });

      expect(fake.saves).toHaveLength(1);
      expect(errors).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps retrying a locked save on flushAll until it lands within the retry budget", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const fake = fakeWorkspace();
      const errors: unknown[] = [];
      const notes = createOpenNotes(fake.workspace, (error) => errors.push(error));
      const handle = await notes.acquire("a1", "s1", "n1");
      if (handle === undefined) throw new Error("Expected the Note to open");

      handle.doc.title = "Closing";
      fake.saves[0]?.done.reject(new Error("database is locked"));
      await vi.advanceTimersByTimeAsync(0);
      let flushed = false;
      const flushing = notes.flushAll({ retryBudgetMs: 2_000 }).then(() => (flushed = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(fake.saves).toHaveLength(2);
      fake.saves[1]?.done.reject(new Error("database is locked"));
      await vi.advanceTimersByTimeAsync(149);
      expect(fake.saves).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.saves).toHaveLength(3);
      expect(flushed).toBe(false);
      fake.saves[2]?.done.resolve();
      await flushing;

      expect(errors).toHaveLength(2);
      expect(fake.stateOf("n1").title).toBe("Closing");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps edits a retry stores while the Note reopens", async () => {
    const fake = fakeWorkspace();
    const errors: unknown[] = [];
    const notes = createOpenNotes(fake.workspace, (error) => errors.push(error));
    const first = await notes.acquire("a1", "s1", "n1");
    if (first === undefined) throw new Error("Expected the Note to open");

    first.doc.title = "Survives";
    fake.saves[0]?.done.reject(new Error("database is locked"));
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    first.release();

    const releaseLoad = fake.holdLoads();
    const reopening = notes.acquire("a1", "s1", "n1");
    await vi.waitFor(() => expect(fake.workspace.loadNote).toHaveBeenCalledTimes(2));
    const flushed = notes.flushAll();
    await vi.waitFor(() => expect(fake.saves).toHaveLength(2));
    fake.saves[1]?.done.resolve();
    await flushed;
    releaseLoad();
    const reopened = await reopening;

    expect(reopened?.doc.title).toBe("Survives");
    expect(fake.saves).toHaveLength(2);
  });

  it("keeps each Account's NoteDoc apart, so a reader never saves an owner's edits", async () => {
    const fake = fakeWorkspace();
    const notes = createOpenNotes(fake.workspace, () => {});
    const reader = await notes.acquire("reader", "s1", "n1");
    const owner = await notes.acquire("owner", "s1", "n1");
    if (reader === undefined || owner === undefined) throw new Error("Expected the Note to open");
    expect(owner.doc).not.toBe(reader.doc);

    owner.doc.title = "Owner draft";
    expect(reader.doc.title).toBe("Owner draft");
    notes.applyRemoteUpdate(
      "s1",
      "n1",
      remoteEdit((doc) => (doc.blocks = [paragraph("Remote")])),
    );
    expect(reader.doc.blocks).toEqual([paragraph("Remote")]);
    expect(owner.doc.blocks).toEqual([paragraph("Remote")]);

    reader.release();
    owner.doc.title = "Owner final";
    fake.saves[0]?.done.resolve();
    await vi.waitFor(() => expect(fake.saves).toHaveLength(2));
    fake.saves[1]?.done.resolve();
    await notes.flushAll();

    expect(fake.workspace.saveNoteUpdate.mock.calls.map(([accountId]) => accountId)).toEqual(["owner", "owner"]);
    expect(fake.stateOf("n1").title).toBe("Owner final");
  });

  it("flushes pending edits on dispose and refuses later acquires", async () => {
    const fake = fakeWorkspace();
    const notes = createOpenNotes(fake.workspace, () => {});
    const handle = await notes.acquire("a1", "s1", "n1");
    if (handle === undefined) throw new Error("Expected the Note to open");
    handle.doc.title = "Last words";

    const disposed = notes.dispose();
    fake.saves[0]?.done.resolve();
    await disposed;

    expect(fake.stateOf("n1").title).toBe("Last words");
    handle.doc.title = "Too late";
    handle.release();
    expect(fake.saves).toHaveLength(1);
    await expect(notes.acquire("a1", "s1", "n1")).rejects.toThrow("closed");
  });
});

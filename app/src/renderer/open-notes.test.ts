import { emptyNoteState, NoteDoc } from "@jukpo/core/note-doc";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { describe, expect, it, vi } from "vitest";
import type { NoteSnapshot } from "../bridge";
import { createOpenNotes, type NoteBridge, type OpenNoteLease, type OpenNoteState } from "./open-notes";

const paragraph = (text: string) => [{ type: "paragraph", content: [{ type: "text", text }] }];

/** A Bridge backed by one stored NoteDoc, with each load and save resolved by the test when it chooses. */
function fakeBridge(initialTitle = "Plan") {
  const stored = new NoteDoc(emptyNoteState);
  stored.title = initialTitle;
  const loads: PromiseWithResolvers<void>[] = [];
  const saves: { delta: Uint8Array; done: PromiseWithResolvers<void> }[] = [];
  const bridge: NoteBridge = {
    loadNote: vi.fn((spaceId: string, noteId: string) => {
      const load = Promise.withResolvers<void>();
      loads.push(load);
      return load.promise.then((): NoteSnapshot => ({
        id: noteId,
        spaceId,
        title: stored.title,
        state: stored.state,
        updatedAt: 1,
      }));
    }),
    editNote: vi.fn((_accountId: string, _spaceId: string, _noteId: string, delta: Uint8Array) => {
      const done = Promise.withResolvers<void>();
      saves.push({ delta, done });
      return done.promise.then(() => stored.apply(delta));
    }),
  };
  return {
    bridge,
    stored,
    saves,
    async finishLoads() {
      for (const load of loads.splice(0)) load.resolve();
      await flush();
    },
    async finishSaves() {
      while (saves.length > 0) {
        for (const save of saves.splice(0)) save.done.resolve();
        await flush();
      }
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function readyState(lease: OpenNoteLease): Extract<OpenNoteState, { kind: "ready" }> {
  const state = lease.getState();
  if (state.kind !== "ready") throw new Error(`Expected a ready Note, got ${state.kind}`);
  return state;
}

/** Edits the body the way the Tiptap binding does, so the undo history treats it as local. */
function editBody(doc: NoteDoc, text: string): void {
  doc.body.doc?.transact(() => {
    doc.blocks = paragraph(text);
  }, ySyncPluginKey);
}

function remoteUpdate(base: NoteDoc, change: (doc: NoteDoc) => void): Uint8Array {
  const other = new NoteDoc(base.state);
  let update: Uint8Array = new Uint8Array();
  other.onEdit((delta) => (update = delta));
  change(other);
  other.destroy();
  return update;
}

describe("open notes", () => {
  it("shares one NoteDoc between leases and closes it after the last release", async () => {
    const fake = fakeBridge();
    const notes = createOpenNotes(fake.bridge);
    const first = notes.acquire("a1", "s1", "n1");
    const second = notes.acquire("a1", "s1", "n1");
    const seen: string[] = [];
    first.subscribe((state) => seen.push(state.kind));
    expect(first.getState()).toEqual({ kind: "loading" });

    await fake.finishLoads();
    expect(fake.bridge.loadNote).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(["ready"]);
    expect(readyState(first).doc).toBe(readyState(second).doc);
    expect(notes.liveTitle("s1", "n1")).toBe("Plan");

    first.release();
    first.release();
    expect(notes.liveTitle("s1", "n1")).toBe("Plan");
    second.release();
    expect(notes.liveTitle("s1", "n1")).toBeUndefined();

    const third = notes.acquire("a1", "s1", "n1");
    expect(third.getState()).toEqual({ kind: "loading" });
    expect(fake.bridge.loadNote).toHaveBeenCalledTimes(2);
    third.release();
  });

  it("saves the first edit at once and merges edits made during that save into one follow-up save", async () => {
    const fake = fakeBridge();
    const notes = createOpenNotes(fake.bridge);
    const lease = notes.acquire("a1", "s1", "n1");
    await fake.finishLoads();
    const { doc } = readyState(lease);

    doc.title = "Plan A";
    expect(fake.bridge.editNote).toHaveBeenCalledTimes(1);
    doc.title = "Plan AB";
    editBody(doc, "Body");
    expect(fake.bridge.editNote).toHaveBeenCalledTimes(1);

    await fake.finishSaves();
    expect(fake.bridge.editNote).toHaveBeenCalledTimes(2);
    expect(fake.stored.title).toBe("Plan AB");
    expect(fake.stored.blocks).toEqual(paragraph("Body"));
    lease.release();
  });

  it("keeps a released Note open until its saves finish, and reuses it when re-acquired meanwhile", async () => {
    const fake = fakeBridge();
    const notes = createOpenNotes(fake.bridge);
    const lease = notes.acquire("a1", "s1", "n1");
    await fake.finishLoads();
    const { doc } = readyState(lease);

    doc.title = "Draft";
    lease.release();
    expect(notes.liveTitle("s1", "n1")).toBe("Draft");

    const again = notes.acquire("a1", "s1", "n1");
    expect(readyState(again).doc).toBe(doc);
    await fake.finishSaves();
    expect(notes.liveTitle("s1", "n1")).toBe("Draft");
    expect(fake.bridge.loadNote).toHaveBeenCalledTimes(1);

    doc.title = "Final";
    again.release();
    expect(notes.liveTitle("s1", "n1")).toBe("Final");
    await fake.finishSaves();
    expect(notes.liveTitle("s1", "n1")).toBeUndefined();
    expect(fake.stored.title).toBe("Final");
  });

  it("buffers Server updates that arrive while loading and merges them without saving them back", async () => {
    const fake = fakeBridge();
    const notes = createOpenNotes(fake.bridge);
    const lease = notes.acquire("a1", "s1", "n1");
    notes.applyRemote(
      "s1",
      "n1",
      remoteUpdate(fake.stored, (doc) => (doc.blocks = paragraph("From phone"))),
    );
    notes.applyRemote("s1", "other", new Uint8Array([1]));

    await fake.finishLoads();
    const { doc, undoManager } = readyState(lease);
    expect(doc.blocks).toEqual(paragraph("From phone"));
    expect(undoManager.canUndo()).toBe(false);

    notes.applyRemote(
      "s1",
      "n1",
      remoteUpdate(doc, (other) => (other.title = "Plan (phone)")),
    );
    expect(doc.title).toBe("Plan (phone)");
    expect(undoManager.canUndo()).toBe(false);
    expect(fake.bridge.editNote).not.toHaveBeenCalled();
    lease.release();
  });

  it("undoes and redoes title and body edits as one history while leaving remote edits alone", async () => {
    const fake = fakeBridge();
    const notes = createOpenNotes(fake.bridge);
    const lease = notes.acquire("a1", "s1", "n1");
    await fake.finishLoads();
    const { doc, undoManager } = readyState(lease);

    doc.title = "Plan v2";
    undoManager.stopCapturing();
    editBody(doc, "Mine");
    undoManager.stopCapturing();
    const exclaim = remoteUpdate(doc, (other) => (other.title = `${other.title}!`));
    fake.stored.apply(exclaim);
    notes.applyRemote("s1", "n1", exclaim);
    expect(doc.title).toBe("Plan v2!");

    undoManager.undo();
    expect(doc.blocks).toEqual([]);
    expect(doc.title).toBe("Plan v2!");
    undoManager.undo();
    expect(doc.title).toBe("Plan!");
    expect(undoManager.canUndo()).toBe(false);

    undoManager.redo();
    undoManager.redo();
    expect(doc.title).toBe("Plan v2!");
    expect(doc.blocks).toEqual(paragraph("Mine"));

    await fake.finishSaves();
    expect(fake.stored.title).toBe("Plan v2!");
    expect(fake.stored.blocks).toEqual(paragraph("Mine"));
    lease.release();
  });

  it("attributes edits to the newly acquired Account and tracks saving transitions", async () => {
    const fake = fakeBridge();
    const notes = createOpenNotes(fake.bridge);
    const leaseA = notes.acquire("a1", "s1", "n1");
    const savingStates: boolean[] = [];
    leaseA.subscribe((state) => {
      if (state.kind === "ready") savingStates.push(state.saving);
    });
    await fake.finishLoads();
    const { doc } = readyState(leaseA);

    doc.title = "From A";
    expect(readyState(leaseA).saving).toBe(true);
    leaseA.release();

    const leaseB = notes.acquire("a2", "s1", "n1");
    doc.title = "From B";
    await fake.finishSaves();

    const editCalls = vi.mocked(fake.bridge.editNote).mock.calls;
    expect(editCalls.map((call) => call[0])).toEqual(["a1", "a2"]);
    expect(readyState(leaseB).saving).toBe(false);
    expect(savingStates).toEqual([false, true]);
    leaseB.release();
  });

  it("reports title changes as they happen and when a Note closes", async () => {
    const fake = fakeBridge();
    const notes = createOpenNotes(fake.bridge);
    const titles: (string | undefined)[] = [];
    notes.onTitleChange(() => titles.push(notes.liveTitle("s1", "n1")));
    const lease = notes.acquire("a1", "s1", "n1");
    await fake.finishLoads();
    readyState(lease).doc.title = "Plan 2";
    lease.release();
    await fake.finishSaves();
    expect(titles).toEqual(["Plan", "Plan 2", undefined]);
  });

  it("shows load failures and retries a failed save with the next edit", async () => {
    const fake = fakeBridge();
    const failures: unknown[] = [];
    const notes = createOpenNotes(fake.bridge, { onSaveError: (error) => failures.push(error) });

    vi.mocked(fake.bridge.loadNote).mockRejectedValueOnce(new Error("That note no longer exists."));
    const missing = notes.acquire("a1", "s1", "gone");
    await flush();
    expect(missing.getState()).toEqual({ kind: "error", message: "That note no longer exists." });
    missing.release();

    const lease = notes.acquire("a1", "s1", "n1");
    await fake.finishLoads();
    const { doc } = readyState(lease);
    vi.mocked(fake.bridge.editNote).mockRejectedValueOnce(new Error("disk full"));
    doc.title = "Plan X";
    await flush();
    expect(failures).toEqual([new Error("disk full")]);
    expect(fake.stored.title).toBe("Plan");

    editBody(doc, "Again");
    await fake.finishSaves();
    expect(fake.stored.title).toBe("Plan X");
    expect(fake.stored.blocks).toEqual(paragraph("Again"));
    lease.release();
  });

  it("closes every Note on destroy once pending saves finish", async () => {
    const fake = fakeBridge();
    const notes = createOpenNotes(fake.bridge);
    const lease = notes.acquire("a1", "s1", "n1");
    await fake.finishLoads();
    readyState(lease).doc.title = "Last words";
    notes.destroy();
    lease.release();
    expect(notes.liveTitle("s1", "n1")).toBe("Last words");
    await fake.finishSaves();
    expect(notes.liveTitle("s1", "n1")).toBeUndefined();
    expect(fake.stored.title).toBe("Last words");
    expect(() => notes.acquire("a1", "s1", "n1")).toThrow();
  });
});

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { emptyNoteState, NoteDoc } from "./note-doc";
import {
  emptyTreeState,
  noteIdsInTreeUpdate,
  SpaceTree,
  type NoteStates,
  type TreeEdit,
  type TreeItem,
  type TreeView,
} from "./space-tree";

type Copy = { tree: Uint8Array; notes: Map<string, Uint8Array> };

const note = (id: string): TreeItem => ({ kind: "note", id });
const folder = (id: string): TreeItem => ({ kind: "folder", id });

function edit(copy: Copy, ...edits: TreeEdit[]): Copy {
  const tree = new SpaceTree(copy.tree);
  for (const change of edits) tree.edit(change, (id) => copy.notes.get(id));
  const { state } = tree;
  tree.destroy();
  return { ...copy, tree: state };
}

function write(copy: Copy, id: string, change: (doc: NoteDoc) => void): Copy {
  const doc = new NoteDoc(copy.notes.get(id) ?? emptyNoteState);
  change(doc);
  const notes = new Map(copy.notes).set(id, doc.state);
  doc.destroy();
  return { ...copy, notes };
}

function view(copy: Copy, notes: NoteStates = (id) => copy.notes.get(id)): TreeView {
  const tree = new SpaceTree(copy.tree);
  const shown = tree.view(notes);
  tree.destroy();
  return shown;
}

function merge(a: Copy, b: Copy): Copy {
  const notes = new Map(a.notes);
  for (const [id, state] of b.notes) notes.set(id, Y.mergeUpdates([notes.get(id) ?? emptyNoteState, state]));
  return { tree: Y.mergeUpdates([a.tree, b.tree]), notes };
}

function merged(a: Copy, b: Copy): TreeView {
  const shown = view(merge(a, b));
  expect(view(merge(b, a))).toEqual(shown);
  return shown;
}

function kitchen(): Copy {
  let copy: Copy = { tree: emptyTreeState, notes: new Map() };
  copy = edit(
    copy,
    { type: "addFolder", id: "recipes", parent: null, name: "Recipes", at: 1 },
    { type: "addFolder", id: "pantry", parent: null, name: "Pantry", at: 2 },
    { type: "addNote", id: "bread", parent: "recipes", at: 3 },
    { type: "addNote", id: "soup", parent: "recipes", at: 4 },
  );
  copy = write(copy, "bread", (doc) => (doc.title = "Bread"));
  return write(copy, "soup", (doc) => (doc.title = "Lentil soup"));
}

const places = (shown: TreeView) => [...shown.folders, ...shown.notes].map(({ id, parent }) => [id, parent]);
const trashed = (shown: TreeView) => shown.trash.map(({ item, parent, notes }) => [item.id, parent, notes.length]);
const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

describe("SpaceTree", () => {
  it("places items with their names and icons and rejects invalid operations", () => {
    const copy = edit(
      kitchen(),
      { type: "move", item: folder("pantry"), parent: "recipes" },
      { type: "rename", folder: "pantry", name: "Larder" },
      { type: "setIcon", item: note("soup"), icon: "bowl" },
    );
    expect(view(copy)).toEqual({
      folders: [
        { id: "pantry", parent: "recipes", name: "Larder", icon: null, createdAt: 2, deletedAt: null },
        { id: "recipes", parent: null, name: "Recipes", icon: null, createdAt: 1, deletedAt: null },
      ],
      notes: [
        { id: "bread", parent: "recipes", icon: null, createdAt: 3, deletedAt: null },
        { id: "soup", parent: "recipes", icon: "bowl", createdAt: 4, deletedAt: null },
      ],
      erasedNotes: [],
      trash: [],
    });

    expect(() => edit(copy, { type: "move", item: folder("recipes"), parent: "pantry" })).toThrow();
    expect(() => edit(copy, { type: "move", item: folder("recipes"), parent: "recipes" })).toThrow();
    expect(() => edit(copy, { type: "move", item: note("bread"), parent: "bread" })).toThrow();
    expect(() => edit(copy, { type: "addNote", id: "jam", parent: "elsewhere", at: 5 })).toThrow();
    expect(() => edit(copy, { type: "addNote", id: "bread", parent: null, at: 5 })).toThrow();
    expect(() => edit(copy, { type: "rename", folder: "bread", name: "Loaf" })).toThrow();
  });

  it("groups each deletion in Trash and restores only what that deletion took", () => {
    const copy = edit(
      kitchen(),
      { type: "delete", item: note("bread"), at: 1_000 },
      { type: "delete", item: folder("recipes"), at: 2_000 },
    );
    expect(places(view(copy))).toEqual([
      ["pantry", null],
      ["recipes", null],
      ["bread", null],
      ["soup", null],
    ]);
    expect(view(copy).trash).toEqual([
      { item: note("bread"), parent: null, deletedAt: 1_000, notes: [] },
      { item: folder("recipes"), parent: null, deletedAt: 2_000, notes: ["soup"] },
    ]);
    expect(() => edit(copy, { type: "addNote", id: "jam", parent: "recipes", at: 5 })).toThrow();

    const restored = edit(copy, { type: "restore", item: folder("recipes") });
    expect(view(restored).notes.map(({ id, deletedAt }) => [id, deletedAt])).toEqual([
      ["bread", 1_000],
      ["soup", null],
    ]);
    expect(trashed(view(restored))).toEqual([["bread", "recipes", 0]]);

    const alone = edit(copy, { type: "restore", item: note("bread") });
    expect(view(alone).notes.map(({ id, parent, deletedAt }) => [id, parent, deletedAt])).toEqual([
      ["bread", null, null],
      ["soup", null, 2_000],
    ]);
    const both = edit(alone, { type: "restore", item: folder("recipes") });
    expect(places(view(both))).toEqual([
      ["pantry", null],
      ["recipes", null],
      ["bread", null],
      ["soup", "recipes"],
    ]);
  });

  it("keeps a concurrently moved Note live when its old Folder is deleted", () => {
    const start = kitchen();
    const deleter = edit(start, { type: "delete", item: folder("recipes"), at: 1_000 });
    const mover = edit(start, { type: "move", item: note("bread"), parent: "pantry" });

    const shown = merged(deleter, mover);
    expect(shown.notes.map(({ id, parent, deletedAt }) => [id, parent, deletedAt])).toEqual([
      ["bread", "pantry", null],
      ["soup", null, 1_000],
    ]);
    expect(trashed(shown)).toEqual([["recipes", null, 1]]);
  });

  it("rescues a Note edited concurrently with deletion, even when the edit only deletes text", () => {
    const start = write(kitchen(), "bread", (doc) => (doc.blocks = [paragraph("Flour, water, salt")]));
    const deleter = edit(start, { type: "delete", item: note("bread"), at: 1_000 });
    const typed = write(start, "bread", (doc) => (doc.blocks = [paragraph("Flour, water, salt, yeast")]));
    const cut = write(start, "bread", (doc) => doc.body.delete(0, 1));

    expect(merged(deleter, typed).trash).toEqual([]);
    expect(merged(deleter, cut).trash).toEqual([]);

    const seen = edit(merge(start, typed), { type: "delete", item: note("bread"), at: 2_000 });
    expect(trashed(merged(seen, typed))).toEqual([["bread", "recipes", 0]]);
  });

  it("never treats an unloaded Note's missing state as seen by a deletion", () => {
    const start = kitchen();
    const deleted = edit(start, { type: "delete", item: note("bread"), at: 1_000 });

    // Device has the tree deletion but has not loaded `bread` yet.
    const unloaded = view(deleted, (id) => (id === "bread" ? undefined : deleted.notes.get(id)));
    expect(unloaded.trash).toEqual([]);
    expect(unloaded.notes.find((n) => n.id === "bread")?.deletedAt).toBeNull();

    // Once `bread` loads at the seen state, it shows in Trash.
    expect(trashed(view(deleted))).toEqual([["bread", "recipes", 0]]);
  });

  it("rescues an unloaded Note when one device deletes it unloaded while another edits it", () => {
    const baseTree = edit(
      { tree: emptyTreeState, notes: new Map() },
      { type: "addFolder", id: "recipes", parent: null, name: "Recipes", at: 1 },
      { type: "addNote", id: "bread", parent: "recipes", at: 2 },
    );

    // Device A has not loaded `bread` (`notes("bread") === undefined`) and deletes the folder.
    const deviceA = edit(baseTree, { type: "delete", item: folder("recipes"), at: 1_000 });
    // Before loading `bread`, Device A does not falsely report `bread` as deleted.
    const viewAUnloaded = view(deviceA);
    expect(viewAUnloaded.notes).toEqual([{ id: "bread", parent: null, icon: null, createdAt: 2, deletedAt: null }]);
    expect(viewAUnloaded.trash).toEqual([{ item: folder("recipes"), parent: null, deletedAt: 1_000, notes: [] }]);

    // Device B concurrently edits `bread`.
    const deviceB = write(baseTree, "bread", (doc) => (doc.title = "Sourdough"));

    // After merging, both devices keep `bread` live at the top because Device A never saw the edit.
    const shown = merged(deviceA, deviceB);
    expect(shown.notes).toEqual([{ id: "bread", parent: null, icon: null, createdAt: 2, deletedAt: null }]);
    expect(shown.trash).toEqual([{ item: folder("recipes"), parent: null, deletedAt: 1_000, notes: [] }]);

    // If `bread` had remained empty (`emptyNoteState`), once loaded it converges to Trash with its folder.
    const deviceBEmpty: Copy = { ...baseTree, notes: new Map([["bread", emptyNoteState]]) };
    const shownEmpty = merged(deviceA, deviceBEmpty);
    expect(shownEmpty.trash).toEqual([{ item: folder("recipes"), parent: null, deletedAt: 1_000, notes: ["bread"] }]);
  });

  it("rescues a concurrently renamed Folder while leaving its untouched Notes in Trash", () => {
    const start = kitchen();
    const deleter = edit(start, { type: "delete", item: folder("recipes"), at: 1_000 });
    const renamer = edit(start, { type: "rename", folder: "recipes", name: "Baking" });

    const shown = merged(deleter, renamer);
    expect(shown.folders.find((f) => f.id === "recipes")).toMatchObject({
      id: "recipes",
      parent: null,
      name: "Baking",
      deletedAt: null,
    });
    expect(trashed(shown)).toEqual([
      ["bread", "recipes", 0],
      ["soup", "recipes", 0],
    ]);
  });

  it("lets restore beat a concurrent delete, but not a later delete that observed the restore", () => {
    const start = kitchen();
    const restorer = edit(
      start,
      { type: "delete", item: note("bread"), at: 1_000 },
      { type: "restore", item: note("bread") },
    );
    const deleter = edit(start, { type: "delete", item: note("bread"), at: 1_500 });
    expect(merged(restorer, deleter).trash).toEqual([]);

    const again = edit(merge(restorer, deleter), { type: "delete", item: note("bread"), at: 2_000 });
    expect(trashed(merged(again, restorer))).toEqual([["bread", "recipes", 0]]);
  });

  it("breaks concurrent move cycles deterministically by moving the lowest ID to the top", () => {
    const start = edit(
      { tree: emptyTreeState, notes: new Map([["boxes", emptyNoteState]]) },
      { type: "addFolder", id: "basement", parent: null, name: "Basement", at: 1 },
      { type: "addFolder", id: "attic", parent: null, name: "Attic", at: 2 },
      { type: "addNote", id: "boxes", parent: "basement", at: 3 },
    );
    const one = edit(start, { type: "move", item: folder("attic"), parent: "basement" });
    const other = edit(start, { type: "move", item: folder("basement"), parent: "attic" });

    const both = merge(one, other);
    expect(places(merged(one, other))).toEqual([
      ["attic", null],
      ["basement", "attic"],
      ["boxes", "basement"],
    ]);
    expect(() => edit(both, { type: "move", item: folder("attic"), parent: "basement" })).toThrow();
    const deleted = edit(both, { type: "delete", item: folder("attic"), at: 1_000 });
    expect(trashed(view(deleted))).toEqual([["attic", null, 1]]);
  });

  it("erases Trash entries permanently and respects Server-erased Notes", () => {
    const copy = edit(
      kitchen(),
      { type: "delete", item: note("bread"), at: 1_000 },
      { type: "delete", item: folder("recipes"), at: 2_000 },
    );
    expect(() => edit(copy, { type: "erase", item: folder("pantry") })).toThrow();

    const erased = edit(copy, { type: "erase", item: folder("recipes") });
    expect(view(erased).erasedNotes).toEqual(["soup"]);
    expect(trashed(view(erased))).toEqual([["bread", null, 0]]);
    const late = merge(
      erased,
      write(copy, "soup", (doc) => (doc.title = "Pea soup")),
    );
    expect(view(late).notes.map(({ id }) => id)).toEqual(["bread"]);
    expect(() => edit(erased, { type: "restore", item: folder("recipes") })).toThrow();

    const emptied = edit(erased, { type: "emptyTrash" });
    expect(view(emptied)).toEqual({
      folders: [{ id: "pantry", parent: null, name: "Pantry", icon: null, createdAt: 2, deletedAt: null }],
      notes: [],
      erasedNotes: ["bread", "soup"],
      trash: [],
    });

    const serverErased = view(copy, (id) => (id === "soup" ? "erased" : copy.notes.get(id)));
    expect(serverErased.erasedNotes).toEqual(["soup"]);
    expect(serverErased.notes.map(({ id }) => id)).toEqual(["bread"]);
  });

  it("keeps edit tracking bounded in size across many edits by one client", () => {
    const start = kitchen();
    const notes: NoteStates = (id) => start.notes.get(id);
    const tree = new SpaceTree(start.tree, 7);

    tree.edit({ type: "rename", folder: "pantry", name: "Pantry 0" }, notes);
    const sizeAfter1 = tree.state.length;

    for (let i = 1; i <= 500; i++) {
      tree.edit({ type: "rename", folder: "pantry", name: `Pantry ${i}` }, notes);
    }
    const sizeAfter500 = tree.state.length;
    tree.destroy();

    // Bounded per-client counter stays nearly flat instead of growing linearly with edit count.
    expect(sizeAfter500 - sizeAfter1).toBeLessThan(128);
  });

  it("keeps incremental index consistent with fresh loads across interleaved edits, applies, and views", () => {
    const start = kitchen();
    const notes: NoteStates = (id) => start.notes.get(id);
    const mine = new SpaceTree(start.tree, 1);
    const theirs = new SpaceTree(start.tree, 2);

    const u1 = mine.edit({ type: "rename", folder: "pantry", name: "Larder" }, notes);
    const u2 = mine.edit({ type: "setIcon", item: note("soup"), icon: "bowl" }, notes);
    const u3 = theirs.edit({ type: "move", item: note("bread"), parent: "pantry" }, notes);
    const u4 = mine.edit({ type: "delete", item: folder("recipes"), at: 1_000 }, notes);
    const u5 = mine.edit({ type: "delete", item: folder("recipes"), at: 2_000 }, notes);
    expect(u5).toBeUndefined();

    // Apply in reverse order across both trees and check live incremental view matches a fresh SpaceTree load.
    for (const u of [u4, u2, u1]) if (u) theirs.apply(u);
    if (u3) mine.apply(u3);

    const mineView = mine.view(notes);
    const theirsView = theirs.view(notes);
    const fresh = new SpaceTree(mine.state);
    expect(mineView).toEqual(theirsView);
    expect(mineView).toEqual(fresh.view(notes));
    fresh.destroy();

    const uRestore = mine.edit({ type: "restore", item: folder("recipes") }, notes);
    if (uRestore) theirs.apply(uRestore);
    const freshAfterRestore = new SpaceTree(mine.state);
    expect(mine.view(notes)).toEqual(theirs.view(notes));
    expect(mine.view(notes)).toEqual(freshAfterRestore.view(notes));
    freshAfterRestore.destroy();

    const uDelBread = mine.edit({ type: "delete", item: note("bread"), at: 3_000 }, notes);
    const uDelSoup = mine.edit({ type: "delete", item: note("soup"), at: 4_000 }, notes);
    const uEraseBread = mine.edit({ type: "erase", item: note("bread") }, notes);
    for (const u of [uDelBread, uDelSoup, uEraseBread]) if (u) theirs.apply(u);
    const freshAfterErase = new SpaceTree(mine.state);
    expect(mine.view(notes)).toEqual(theirs.view(notes));
    expect(mine.view(notes)).toEqual(freshAfterErase.view(notes));
    freshAfterErase.destroy();

    const uEmpty = mine.edit({ type: "emptyTrash" }, notes);
    if (uEmpty) theirs.apply(uEmpty);
    const freshAfterEmpty = new SpaceTree(mine.state);
    expect(mine.view(notes)).toEqual(theirs.view(notes));
    expect(mine.view(notes)).toEqual(freshAfterEmpty.view(notes));
    freshAfterEmpty.destroy();

    mine.destroy();
    theirs.destroy();
  });

  it("converges to the same acyclic TreeView for arbitrary concurrent edits across devices", () => {
    const folderIds = ["f1", "f2", "f3"] as const;
    const noteIds = ["n1", "n2"] as const;

    type Op =
      | { kind: "moveFolder"; id: (typeof folderIds)[number]; parent: (typeof folderIds)[number] | null }
      | { kind: "moveNote"; id: (typeof noteIds)[number]; parent: (typeof folderIds)[number] | null }
      | { kind: "rename"; id: (typeof folderIds)[number]; name: string }
      | { kind: "icon"; target: TreeItem; icon: string | null }
      | { kind: "delete"; target: TreeItem; at: number }
      | { kind: "restore"; target: TreeItem }
      | { kind: "editNote"; id: (typeof noteIds)[number]; title: string };

    const targetArb: fc.Arbitrary<TreeItem> = fc.oneof(
      fc.constantFrom(...folderIds).map((id) => folder(id)),
      fc.constantFrom(...noteIds).map((id) => note(id)),
    );
    const opArb: fc.Arbitrary<Op> = fc.oneof(
      fc.record({
        kind: fc.constant("moveFolder" as const),
        id: fc.constantFrom(...folderIds),
        parent: fc.option(fc.constantFrom(...folderIds), { nil: null }),
      }),
      fc.record({
        kind: fc.constant("moveNote" as const),
        id: fc.constantFrom(...noteIds),
        parent: fc.option(fc.constantFrom(...folderIds), { nil: null }),
      }),
      fc.record({
        kind: fc.constant("rename" as const),
        id: fc.constantFrom(...folderIds),
        name: fc.constantFrom("A", "B", "C"),
      }),
      fc.record({
        kind: fc.constant("icon" as const),
        target: targetArb,
        icon: fc.option(fc.constantFrom("star", "leaf"), { nil: null }),
      }),
      fc.record({
        kind: fc.constant("delete" as const),
        target: targetArb,
        at: fc.integer({ min: 100, max: 500 }),
      }),
      fc.record({ kind: fc.constant("restore" as const), target: targetArb }),
      fc.record({
        kind: fc.constant("editNote" as const),
        id: fc.constantFrom(...noteIds),
        title: fc.constantFrom("One", "Two", "Three"),
      }),
    );

    const runOps = (base: Copy, ops: Op[], client: number): Copy => {
      const notes = new Map(base.notes);
      const tree = new SpaceTree(base.tree, client);
      const getNote: NoteStates = (id) => notes.get(id);
      for (const op of ops) {
        try {
          switch (op.kind) {
            case "moveFolder":
              tree.edit({ type: "move", item: folder(op.id), parent: op.parent }, getNote);
              break;
            case "moveNote":
              tree.edit({ type: "move", item: note(op.id), parent: op.parent }, getNote);
              break;
            case "rename":
              tree.edit({ type: "rename", folder: op.id, name: op.name }, getNote);
              break;
            case "icon":
              tree.edit({ type: "setIcon", item: op.target, icon: op.icon }, getNote);
              break;
            case "delete":
              tree.edit({ type: "delete", item: op.target, at: op.at }, getNote);
              break;
            case "restore":
              tree.edit({ type: "restore", item: op.target }, getNote);
              break;
            case "editNote": {
              const doc = new NoteDoc(notes.get(op.id) ?? emptyNoteState);
              doc.title = op.title;
              notes.set(op.id, doc.state);
              doc.destroy();
              break;
            }
          }
        } catch {
          // Invalid local operations (e.g. moving a folder into itself) are expected to throw without mutating.
        }
      }
      const state = tree.state;
      tree.destroy();
      return { tree: state, notes };
    };

    const base = edit(
      {
        tree: emptyTreeState,
        notes: new Map([
          ["n1", emptyNoteState],
          ["n2", emptyNoteState],
        ]),
      },
      { type: "addFolder", id: "f1", parent: null, name: "F1", at: 1 },
      { type: "addFolder", id: "f2", parent: null, name: "F2", at: 2 },
      { type: "addFolder", id: "f3", parent: null, name: "F3", at: 3 },
      { type: "addNote", id: "n1", parent: "f1", at: 4 },
      { type: "addNote", id: "n2", parent: "f2", at: 5 },
    );

    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 8 }), fc.array(opArb, { maxLength: 8 }), (opsA, opsB) => {
        const a = runOps(base, opsA, 11);
        const b = runOps(base, opsB, 22);
        const shown = merged(a, b);

        // Every folder parent chain must terminate without a cycle.
        const folderParents = new Map(shown.folders.map((f) => [f.id, f.parent]));
        for (const f of shown.folders) {
          const seen = new Set<string>();
          let cur: string | null = f.id;
          while (cur !== null) {
            expect(seen.has(cur)).toBe(false);
            seen.add(cur);
            cur = folderParents.get(cur) ?? null;
          }
        }
      }),
    );
  });

  it("rejects invalid Yjs updates", () => {
    expect(() => new SpaceTree(new Uint8Array([255, 255, 255]))).toThrow();
    const tree = new SpaceTree(emptyTreeState);
    expect(() => tree.apply(new Uint8Array([1, 2, 3]))).toThrow();
    tree.destroy();
  });

  it("ignores malformed remote entries, NaN timestamps, unsafe seqs, and corrupt snapshots", () => {
    const raw = new Y.Doc();
    const items = raw.getMap("items");
    items.set("garbage", "not-a-map");

    const fields = new Y.Map<unknown>();
    items.set("n1", fields);
    fields.set("kind", "note");
    fields.set("parent", [null, 1, Number.MAX_SAFE_INTEGER]);
    fields.set("at", Number.NaN);
    const deletions = new Y.Map<unknown>();
    fields.set("deletions", deletions);

    const nanDeletion = new Y.Map<unknown>();
    nanDeletion.set("at", Number.NaN);
    nanDeletion.set("edits", { parent: "", name: "", icon: "", restored: "" });
    nanDeletion.set("seen", Y.encodeSnapshot(Y.snapshot(new Y.Doc())));
    deletions.set("1:0", nanDeletion);

    const corruptSeen = new Y.Map<unknown>();
    corruptSeen.set("at", 500);
    corruptSeen.set("edits", { parent: "", name: "", icon: "", restored: "" });
    corruptSeen.set("seen", new Uint8Array([255, 255, 255]));
    deletions.set("2:0", corruptSeen);

    const tree = new SpaceTree(Y.encodeStateAsUpdate(raw), 9);
    const notes: NoteStates = (id) => (id === "n1" ? emptyNoteState : undefined);
    expect(tree.view(notes)).toEqual({
      folders: [],
      notes: [{ id: "n1", parent: null, icon: null, createdAt: null, deletedAt: null }],
      erasedNotes: [],
      trash: [],
    });

    // Local edits after boundary seq values (MAX_SAFE_INTEGER - 1 and MAX_SAFE_INTEGER)
    // remain readable and advance stamps.
    fields.set("icon", ["star", 1, Number.MAX_SAFE_INTEGER - 1]);
    const treeBoundary = new SpaceTree(Y.encodeStateAsUpdate(raw), 9);
    treeBoundary.edit({ type: "setIcon", item: note("n1"), icon: "leaf" }, notes);
    expect(treeBoundary.view(notes).notes[0]?.icon).toBe("leaf");
    treeBoundary.edit({ type: "setIcon", item: note("n1"), icon: "flame" }, notes);
    expect(treeBoundary.view(notes).notes[0]?.icon).toBe("flame");
    treeBoundary.destroy();

    raw.destroy();
    tree.destroy();
  });

  it("leaves the tree untouched if deleting encounters a corrupt Note state", () => {
    const start = kitchen();
    const tree = new SpaceTree(start.tree, 3);
    const before = tree.state;
    const corruptNotes: NoteStates = (id) => (id === "soup" ? new Uint8Array([255, 255, 255]) : start.notes.get(id));

    expect(() => tree.edit({ type: "delete", item: folder("recipes"), at: 1_000 }, corruptNotes)).toThrow();
    expect(tree.state).toEqual(before);
    expect(tree.view((id) => start.notes.get(id)).trash).toEqual([]);
    tree.destroy();
  });

  it("extracts created note IDs from incremental deltas with a reused client ID and from checkpoints", () => {
    const tree = new SpaceTree(emptyTreeState, 42);
    try {
      const noNotes: NoteStates = () => undefined;
      const first = tree.edit({ type: "addNote", id: "n1", parent: null, at: 10 }, noNotes);
      const folderDelta = tree.edit({ type: "addFolder", id: "f1", parent: null, name: "Docs", at: 20 }, noNotes);
      const second = tree.edit({ type: "addNote", id: "n2", parent: "f1", at: 30 }, noNotes);
      const move = tree.edit({ type: "move", item: note("n1"), parent: "f1" }, noNotes);
      expect(noteIdsInTreeUpdate(first ?? emptyTreeState)).toEqual(new Set(["n1"]));
      expect(noteIdsInTreeUpdate(folderDelta ?? emptyTreeState)).toEqual(new Set());
      expect(noteIdsInTreeUpdate(second ?? emptyTreeState)).toEqual(new Set(["n2"]));
      expect(noteIdsInTreeUpdate(move ?? emptyTreeState)).toEqual(new Set());
      expect(noteIdsInTreeUpdate(tree.state)).toEqual(new Set(["n1", "n2"]));
    } finally {
      tree.destroy();
    }
  });
});

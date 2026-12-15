import { describe, expect, it } from "vitest";
import type { FolderSummary, NoteSummary } from "../bridge";
import {
  ancestorsOf,
  buildTree,
  contentsSummary,
  findReadme,
  folderContents,
  isDescendant,
  isNoteSort,
  noteDisplayTitle,
  subtreeFolderCount,
  subtreeNotes,
} from "./tree";

const folder = (id: string, name: string, parentId: string | null = null, createdAt = 100): FolderSummary => ({
  id,
  spaceId: "s1",
  parentId,
  name,
  icon: null,
  createdAt,
});

const note = (
  id: string,
  title: string,
  parentId: string | null = null,
  updatedAt = 100,
  createdAt = 100,
): NoteSummary => ({
  id,
  spaceId: "s1",
  parentId,
  title,
  icon: null,
  createdAt,
  updatedAt,
});

describe("tree", () => {
  it("nests folders before notes and respects all six sort orders", () => {
    const folders = [folder("f2", "Zebra", null, 300), folder("f1", "Alpha", null, 100), folder("f3", "Nested", "f1")];
    const notes = [
      note("n1", "Bravo", null, 300, 100),
      note("n2", "", null, 100, 500),
      note("n3", "Alpha Note", "f1", 200, 200),
    ];

    const byNameAsc = buildTree(folders, notes, "name-asc");
    expect(
      byNameAsc.map((node) => (node.kind === "folder" ? node.folder.name : noteDisplayTitle(node.note.title))),
    ).toEqual(["Alpha", "Zebra", "Bravo", "Untitled"]);
    const alpha = byNameAsc[0];
    expect(alpha?.kind).toBe("folder");
    if (alpha?.kind === "folder") {
      expect(alpha.children.map((node) => (node.kind === "folder" ? node.folder.name : node.note.title))).toEqual([
        "Nested",
        "Alpha Note",
      ]);
    }

    const byNameDesc = buildTree(folders, notes, "name-desc");
    expect(
      byNameDesc.map((node) => (node.kind === "folder" ? node.folder.name : noteDisplayTitle(node.note.title))),
    ).toEqual(["Zebra", "Alpha", "Untitled", "Bravo"]);

    const byUpdatedDesc = buildTree(folders, notes, "updated-desc");
    expect(byUpdatedDesc.map((node) => (node.kind === "folder" ? node.folder.id : node.note.id))).toEqual([
      "f2",
      "f1",
      "n1",
      "n2",
    ]);

    const byUpdatedAsc = buildTree(folders, notes, "updated-asc");
    expect(byUpdatedAsc.map((node) => (node.kind === "folder" ? node.folder.id : node.note.id))).toEqual([
      "f1",
      "f2",
      "n2",
      "n1",
    ]);

    const byUpdatedNotesDesc = buildTree([], notes, "updated-desc");
    expect(byUpdatedNotesDesc.map((node) => (node.kind === "note" ? node.note.id : ""))).toEqual(["n1", "n3", "n2"]);

    const byUpdatedNotesAsc = buildTree([], notes, "updated-asc");
    expect(byUpdatedNotesAsc.map((node) => (node.kind === "note" ? node.note.id : ""))).toEqual(["n2", "n3", "n1"]);

    // A folder's modified time reflects its newest descendant page, even when the folder itself is older.
    const nestedFolders = [
      folder("old", "Old", null, 100),
      folder("child", "Child", "old", 100),
      folder("new", "New", null, 300),
    ];
    const nestedNotes = [note("deep", "Deep", "child", 600, 100)];
    expect(
      buildTree(nestedFolders, nestedNotes, "updated-desc").map((node) =>
        node.kind === "folder" ? node.folder.id : "",
      ),
    ).toEqual(["old", "new"]);
    expect(
      buildTree(nestedFolders, nestedNotes, "created-desc").map((node) =>
        node.kind === "folder" ? node.folder.id : "",
      ),
    ).toEqual(["new", "old"]);

    const byCreatedDesc = buildTree(folders, notes, "created-desc");
    expect(byCreatedDesc.map((node) => (node.kind === "folder" ? node.folder.id : node.note.id))).toEqual([
      "f2",
      "f1",
      "n2",
      "n1",
    ]);

    const byCreatedAsc = buildTree(folders, notes, "created-asc");
    expect(byCreatedAsc.map((node) => (node.kind === "folder" ? node.folder.id : node.note.id))).toEqual([
      "f1",
      "f2",
      "n1",
      "n2",
    ]);

    expect(isNoteSort("name-asc")).toBe(true);
    expect(isNoteSort("created-desc")).toBe(true);
    expect(isNoteSort("name")).toBe(false);
    expect(isNoteSort(null)).toBe(false);
  });

  it("hoists orphaned items and guards against folder cycles", () => {
    const folders = [folder("f1", "A", "f2"), folder("f2", "B", "f1"), folder("f3", "Orphan", "missing")];
    const notes = [note("n1", "Orphan note", "missing")];

    expect(isDescendant(folders, "f2", "f1")).toBe(true);
    expect(isDescendant(folders, "f3", "f1")).toBe(false);
    expect(isDescendant(folders, null, "f1")).toBe(false);

    const tree = buildTree(folders, notes, "name-asc");
    expect(tree.map((node) => (node.kind === "folder" ? node.folder.id : node.note.id))).toEqual([
      "f1",
      "f2",
      "f3",
      "n1",
    ]);
  });

  it("returns ancestor chain from root to target folder", () => {
    const folders = [folder("f1", "Root"), folder("f2", "Mid", "f1"), folder("f3", "Leaf", "f2")];
    expect(ancestorsOf(folders, "f3")).toEqual(["f1", "f2", "f3"]);
    expect(ancestorsOf(folders, null)).toEqual([]);
  });

  it("finds one folder's contents anywhere in the tree", () => {
    const folders = [folder("f1", "Root"), folder("f2", "Mid", "f1"), folder("f3", "Side")];
    const tree = buildTree(folders, [note("n1", "Deep", "f2"), note("n2", "Top")], "name-asc");
    const ids = (nodes: ReturnType<typeof folderContents>) =>
      nodes?.map((node) => (node.kind === "folder" ? node.folder.id : node.note.id));

    expect(ids(folderContents(tree, null))).toEqual(["f1", "f3", "n2"]);
    expect(ids(folderContents(tree, "f2"))).toEqual(["n1"]);
    expect(ids(folderContents(tree, "f3"))).toEqual([]);
    expect(folderContents(tree, "missing")).toBeUndefined();
  });

  it("summarizes note and folder counts", () => {
    expect(contentsSummary(0, 0)).toBe("Empty");
    expect(contentsSummary(1, 0)).toBe("1 page");
    expect(contentsSummary(0, 2)).toBe("0 pages · 2 folders");
    expect(contentsSummary(3, 1)).toBe("3 pages · 1 folder");
  });

  it("finds a README page scoped to the Space root or a specific folder", () => {
    expect(findReadme([note("n1", "README", "f1"), note("n2", "Notes", null)])).toBeUndefined();
    expect(findReadme([note("n1", "README", "f1"), note("n2", "Notes", null)], "f1")?.id).toBe("n1");
    expect(findReadme([note("n1", " readme.md ", null)])?.id).toBe("n1");
    expect(
      findReadme([note("n1", "readme", null, 500), note("n2", "README.md", null, 300), note("n3", "README", null, 100)])
        ?.id,
    ).toBe("n3");
    expect(findReadme([note("n1", "readme", null, 100), note("n2", "Readme", null, 300)])?.id).toBe("n2");
  });

  it("collects subtree notes and counts descendant folders for a Space or Folder", () => {
    const folders = [folder("f1", "Root"), folder("f2", "Mid", "f1"), folder("f3", "Side")];
    const notes = [note("n1", "Top"), note("n2", "InRoot", "f1"), note("n3", "Deep", "f2"), note("n4", "Other", "f3")];

    expect(subtreeNotes(notes, folders, null).map((n) => n.id)).toEqual(["n1", "n2", "n3", "n4"]);
    expect(subtreeNotes(notes, folders, "f1").map((n) => n.id)).toEqual(["n2", "n3"]);
    expect(subtreeNotes(notes, folders, "f2").map((n) => n.id)).toEqual(["n3"]);
    expect(subtreeNotes(notes, folders, "missing")).toEqual([]);

    expect(subtreeFolderCount(folders, null)).toBe(3);
    expect(subtreeFolderCount(folders, "f1")).toBe(1);
    expect(subtreeFolderCount(folders, "f2")).toBe(0);
    expect(subtreeFolderCount(folders, "missing")).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import type { FolderSummary, NoteSummary } from "../bridge";
import {
  ancestorsOf,
  buildTree,
  contentsSummary,
  findReadme,
  folderContents,
  isDescendant,
  noteDisplayTitle,
} from "./tree";

const folder = (id: string, name: string, parentId: string | null = null): FolderSummary => ({
  id,
  spaceId: "s1",
  parentId,
  name,
  icon: null,
  createdAt: 100,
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
  it("nests folders alphabetically before notes and respects note sort modes", () => {
    const folders = [folder("f2", "Zebra"), folder("f1", "Alpha"), folder("f3", "Nested", "f1")];
    const notes = [
      note("n1", "Bravo", null, 300, 100),
      note("n2", "", null, 100, 500),
      note("n3", "Alpha Note", "f1", 200, 200),
    ];

    const byName = buildTree(folders, notes, "name");
    expect(
      byName.map((node) => (node.kind === "folder" ? node.folder.name : noteDisplayTitle(node.note.title))),
    ).toEqual(["Alpha", "Zebra", "Bravo", "Untitled"]);
    const alpha = byName[0];
    expect(alpha?.kind).toBe("folder");
    if (alpha?.kind === "folder") {
      expect(alpha.children.map((node) => (node.kind === "folder" ? node.folder.name : node.note.title))).toEqual([
        "Nested",
        "Alpha Note",
      ]);
    }

    const byUpdated = buildTree([], notes, "updated");
    expect(byUpdated.map((node) => (node.kind === "note" ? node.note.id : ""))).toEqual(["n1", "n3", "n2"]);

    const byCreated = buildTree([], notes, "created");
    expect(byCreated.map((node) => (node.kind === "note" ? node.note.id : ""))).toEqual(["n2", "n3", "n1"]);
  });

  it("hoists orphaned items and guards against folder cycles", () => {
    const folders = [folder("f1", "A", "f2"), folder("f2", "B", "f1"), folder("f3", "Orphan", "missing")];
    const notes = [note("n1", "Orphan note", "missing")];

    expect(isDescendant(folders, "f2", "f1")).toBe(true);
    expect(isDescendant(folders, "f3", "f1")).toBe(false);
    expect(isDescendant(folders, null, "f1")).toBe(false);

    const tree = buildTree(folders, notes, "name");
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
    const tree = buildTree(folders, [note("n1", "Deep", "f2"), note("n2", "Top")], "name");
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
});

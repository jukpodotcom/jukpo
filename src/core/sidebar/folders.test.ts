import { describe, expect, it } from "vitest";
import type { FolderId } from "../ids";
import {
  addFolder,
  arrange,
  isInFolder,
  choosable,
  deleteFolder,
  dropOnto,
  forgetSpaces,
  moveTo,
  noFolders,
  parseFolders,
  pick,
  pickerRows,
  renameFolder,
  reveal,
  setOpen,
  stepRow,
  type Folders,
} from "./folders";

const f = (n: number) => `f_${String(n).padStart(12, "0")}` as FolderId;
const sp = (id: string, title = id) => ({ id, title });
const make = (...titles: string[]): Folders => titles.reduce((s, t, i) => addFolder(s, f(i + 1), t), noFolders());
const rowsOf = (s: Folders, space: string, q = "") =>
  pickerRows(s, space, q).map((r) =>
    r.kind === "folder" ? r.title + (r.current ? "*" : "") : r.kind === "new" ? `new:${r.title}` : "none",
  );

describe("what is stored", () => {
  it("anything unreadable is no folders, and a malformed entry or a dangling Space is dropped", () => {
    expect(parseFolders("junk")).toEqual(noFolders());
    expect(
      parseFolders({
        folders: [
          { id: "a", title: "A" },
          { id: "a", title: "dup" },
          { title: "no id" },
          { id: "b", title: "B", open: false },
        ],
        of: { s1: "a", s2: "gone", s3: 4 },
      }),
    ).toEqual({
      folders: [
        { id: "a", title: "A", open: true },
        { id: "b", title: "B", open: false },
      ],
      of: { s1: "a" },
    });
  });
});

describe("the order drawn", () => {
  it("folders first, each with its Spaces in the sort (an empty one too), then the Spaces in no folder", () => {
    const state = moveTo(moveTo(make("Zed", "Alpha", "Empty"), "b", f(2)), "d", f(2));
    const names = arrange([sp("a"), sp("b"), sp("c"), sp("d")], state, "name-asc").map((e) =>
      e.kind === "folder" ? `[${e.folder.title}]` : `${e.space.id}@${e.folder ?? "-"}`,
    );
    expect(names).toEqual(["[Alpha]", "b@" + f(2), "d@" + f(2), "[Empty]", "[Zed]", "a@-", "c@-"]);
  });
  it("folders run Z to A only under Name (Z to A)", () => {
    const state = make("A", "B");
    expect(arrange([], state, "name-desc").map((e) => (e.kind === "folder" ? e.folder.title : ""))).toEqual(["B", "A"]);
    expect(arrange([], state, "created-desc").map((e) => (e.kind === "folder" ? e.folder.title : ""))).toEqual([
      "A",
      "B",
    ]);
  });
  it("each folder row says how many Spaces it holds, an empty one 0", () => {
    const state = moveTo(moveTo(make("A", "B"), "x", f(1)), "y", f(1));
    expect(
      arrange([sp("x"), sp("y"), sp("z")], state, "name-asc").flatMap((e) =>
        e.kind === "folder" ? [`${e.folder.title}:${e.count}`] : [],
      ),
    ).toEqual(["A:2", "B:0"]);
  });
  it("a Space is in a folder only if that folder exists", () => {
    const state = moveTo(make("A"), "x", f(1));
    expect([isInFolder(state, "x"), isInFolder(state, "y"), isInFolder({ folders: [], of: { x: f(1) } }, "x")]).toEqual(
      [true, false, false],
    );
  });
  it("a Space that names a folder that is gone is drawn at the top level", () => {
    const state: Folders = { folders: [], of: { a: f(9) } };
    expect(arrange([sp("a")], state, "name-asc")).toEqual([{ kind: "space", space: sp("a"), folder: null }]);
  });
});

describe("making and changing folders", () => {
  it("a new folder is New folder, then New folder 2: the lowest number free", () => {
    let s = addFolder(noFolders(), f(1));
    s = addFolder(s, f(2));
    s = addFolder(s, f(3));
    expect(s.folders.map((x) => x.title)).toEqual(["New folder", "New folder 2", "New folder 3"]);
    s = addFolder(deleteFolder(s, f(2)), f(4));
    expect(s.folders.map((x) => x.title)).toEqual(["New folder", "New folder 3", "New folder 2"]);
  });
  it("a blank or unchanged name is no rename", () => {
    const s = make("A");
    expect(renameFolder(s, f(1), "  ")).toBe(s);
    expect(renameFolder(s, f(1), "A")).toBe(s);
    expect(renameFolder(s, f(1), " B ").folders[0]!.title).toBe("B");
  });
  it("deleting a folder leaves its Spaces in none", () => {
    const s = deleteFolder(moveTo(make("A", "B"), "x", f(1)), f(1));
    expect(s.folders.map((x) => x.title)).toEqual(["B"]);
    expect(s.of).toEqual({});
  });
  it("closing and revealing: a Space shown from search unfolds its folder", () => {
    const s = setOpen(moveTo(make("A"), "x", f(1)), f(1), false);
    expect(s.folders[0]!.open).toBe(false);
    expect(reveal(s, "x").folders[0]!.open).toBe(true);
    expect(reveal(s, "elsewhere")).toBe(s);
  });
  it("moving to a folder that does not exist is moving out", () => {
    expect(moveTo(moveTo(make("A"), "x", f(1)), "x", f(7)).of).toEqual({});
  });
});

describe("what a drop means", () => {
  const state = moveTo(make("A", "B"), "in", f(1));
  it("onto a folder: into it", () => expect(dropOnto(state, "x", { kind: "folder", id: f(2) }).of["x"]).toBe(f(2)));
  it("onto a Space in a folder: into that folder, from another folder too", () => {
    expect(dropOnto(state, "x", { kind: "space", id: "in" }).of["x"]).toBe(f(1));
    expect(dropOnto(moveTo(state, "x", f(2)), "x", { kind: "space", id: "in" }).of["x"]).toBe(f(1));
  });
  it("onto a Space at the top level, the heading or the Move out of folder row: out", () => {
    const inside = moveTo(state, "x", f(2));
    expect(dropOnto(inside, "x", { kind: "space", id: "top" }).of["x"]).toBeUndefined();
    expect(dropOnto(inside, "x", null).of["x"]).toBeUndefined();
  });
});

describe("the Move to… picker", () => {
  const state = moveTo(make("Physics", "chemistry", "Art"), "x", f(1));
  it("lists No folder first when in one, then folders A to Z with the current marked", () => {
    expect(rowsOf(state, "x")).toEqual(["none", "Art", "chemistry", "Physics*", "new:null"]);
  });
  it("has no No folder row for a Space in none", () =>
    expect(rowsOf(state, "y")).toEqual(["Art", "chemistry", "Physics", "new:null"]));
  it('typing keeps the folders with every word (ignoring case and accents) and offers New folder "<name>"', () => {
    expect(rowsOf(state, "y", "CHEM")).toEqual(["chemistry", "new:CHEM"]);
    expect(rowsOf(make("Étude de cas"), "y", "etude cas")).toEqual(["Étude de cas", "new:etude cas"]);
    expect(rowsOf(state, "y", "Biology")).toEqual(["new:Biology"]);
  });
  it("typing a name a folder already has offers no new one", () =>
    expect(rowsOf(state, "y", " art ")).toEqual(["Art"]));
  it("the current folder cannot be picked, and the arrows pass over it", () => {
    const rows = pickerRows(state, "x", "");
    const at = rows.findIndex((r) => r.kind === "folder" && r.current);
    expect(choosable(rows[at]!)).toBe(false);
    expect(pick(state, "x", rows[at]!, () => f(9)).state).toBe(state);
    expect(stepRow(rows, at - 1, 1)).toBe(at + 1);
    expect(stepRow(rows, at + 1, -1)).toBe(at - 1);
    expect(stepRow(rows, rows.length - 1, 1)).toBe(rows.length - 1);
  });
  it("picking No folder moves out; picking a folder moves in", () => {
    const rows = pickerRows(state, "x", "");
    expect(pick(state, "x", rows[0]!, () => f(9)).state.of).toEqual({});
    expect(pick(state, "x", rows[1]!, () => f(9)).state.of["x"]).toBe(f(3));
  });
  it('picking New folder "<name>" makes it and moves in; an empty search makes a numbered one to rename', () => {
    const named = pick(state, "y", { kind: "new", title: "Biology" }, () => f(9));
    expect(named.state.folders.at(-1)).toMatchObject({ id: f(9), title: "Biology" });
    expect([named.state.of["y"], named.rename]).toEqual([f(9), null]);
    const blank = pick(state, "y", { kind: "new", title: null }, () => f(9));
    expect(blank.state.folders.at(-1)!.title).toBe("New folder");
    expect(blank.rename).toBe(f(9));
  });
});

describe("Spaces erased from the record", () => {
  it("lose their folder entries; the folders stay, and nothing else changes", () => {
    const state = moveTo(moveTo(addFolder(noFolders(), f(1), "F"), "x", f(1)), "y", f(1));
    const after = forgetSpaces(state, new Set(["x", "z"]));
    expect(after.of).toEqual({ y: f(1) });
    expect(after.folders).toBe(state.folders);
  });
  it("is the same state when none of them had a folder", () => {
    const state = moveTo(addFolder(noFolders(), f(1), "F"), "x", f(1));
    expect(forgetSpaces(state, new Set(["z"]))).toBe(state);
    expect(forgetSpaces(state, new Set())).toBe(state);
  });
});

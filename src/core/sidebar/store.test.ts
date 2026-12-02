import { describe, expect, it } from "vitest";
import type { FolderId } from "../ids";
import { addFolder, moveTo, noFolders } from "./folders";
import { clampWidth, DEFAULT_SIDEBAR, parseSidebar, serializeSidebar } from "./store";

describe("what the sidebar remembers", () => {
  it("a missing, torn or foreign file is the defaults", () => {
    for (const text of [null, "{ torn", "[]", "7"]) expect(parseSidebar(text)).toEqual(DEFAULT_SIDEBAR);
    expect(DEFAULT_SIDEBAR).toMatchObject({ sort: "name-asc" });
  });
  it("each field falls back by itself", () => {
    expect(
      parseSidebar(JSON.stringify({ sort: "sideways", width: "wide", folders: [{ id: "f", title: "A" }] })),
    ).toMatchObject({
      sort: "name-asc",
      width: DEFAULT_SIDEBAR.width,
      folders: { folders: [{ id: "f", title: "A", open: true }] },
    });
  });
  it("collapsed is only ever true or not", () => {
    expect([
      parseSidebar(JSON.stringify({ collapsed: true })).collapsed,
      parseSidebar(JSON.stringify({ collapsed: "yes" })).collapsed,
      parseSidebar(null).collapsed,
    ]).toEqual([true, false, false]);
  });
  it("a width outside 180 to 420 is brought inside", () => {
    expect([clampWidth(10), clampWidth(900), clampWidth(300.4)]).toEqual([180, 420, 300]);
    expect(parseSidebar(JSON.stringify({ width: 5000 })).width).toBe(420);
  });
  it("what is written reads back, folders and their Spaces too", () => {
    const folders = moveTo(
      addFolder(noFolders(), "f_aaaaaaaaaaaa" as FolderId, "Maths"),
      "s_1",
      "f_aaaaaaaaaaaa" as FolderId,
    );
    const s = { sort: "created-desc", width: 300, collapsed: true, folders } as const;
    expect(parseSidebar(serializeSidebar(s))).toEqual(s);
  });
});

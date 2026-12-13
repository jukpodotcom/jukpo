import { emptyNoteState, NoteDoc } from "@jukpo/core/note-doc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { formats, noteExtensions, shiftTitleOffset } from "./editor-extensions";

describe("noteExtensions", () => {
  it("disables trailingNode, built-in undoRedo, and link while binding Collaboration to the shared UndoManager", () => {
    const doc = new NoteDoc(emptyNoteState);
    const undoManager = new Y.UndoManager([doc.titleText, doc.body]);
    try {
      const extensions = noteExtensions(doc.body, undoManager);
      const starterKit = extensions.find((ext) => ext.name === "starterKit");
      expect(starterKit?.options).toMatchObject({ undoRedo: false, link: false, trailingNode: false });
      expect(extensions.map((ext) => ext.name)).toContain("collaboration");
      expect(extensions.map((ext) => ext.name)).toContain("taskList");
      expect(extensions.map((ext) => ext.name)).toContain("taskItem");
      expect(extensions.map((ext) => ext.name)).toContain("placeholder");
    } finally {
      undoManager.destroy();
      doc.destroy();
    }
  });

  it("groups toolbar formats into contiguous mark, heading, and block groups", () => {
    const groups: string[] = [];
    for (const format of formats) {
      if (groups.at(-1) !== format.group) groups.push(format.group);
    }
    expect(groups).toEqual(["mark", "heading", "block"]);
  });
});

describe("shiftTitleOffset", () => {
  it("shifts caret past inserts strictly before it and handles before vs after affinity at the caret", () => {
    expect(shiftTitleOffset(4, [{ insert: "Pre " }])).toBe(8);
    expect(shiftTitleOffset(0, [{ insert: "Pre " }])).toBe(0);
    expect(shiftTitleOffset(4, [{ retain: 4 }, { insert: "!" }])).toBe(4);
    expect(shiftTitleOffset(4, [{ retain: 6 }, { insert: "!" }])).toBe(4);
    expect(shiftTitleOffset(0, [{ insert: "Hello" }], "after")).toBe(5);
    expect(shiftTitleOffset(5, [{ retain: 5 }, { insert: " world" }], "after")).toBe(11);
    expect(shiftTitleOffset(4, [{ retain: 6 }, { insert: "!" }], "after")).toBe(4);
  });

  it("shifts caret back across deletes before or spanning it and ignores deletes after it", () => {
    expect(shiftTitleOffset(8, [{ delete: 3 }])).toBe(5);
    expect(shiftTitleOffset(5, [{ retain: 2 }, { delete: 6 }])).toBe(2);
    expect(shiftTitleOffset(2, [{ retain: 4 }, { delete: 3 }])).toBe(2);
  });

  it("handles mixed retain, delete, and insert deltas", () => {
    const delta = [{ retain: 2 }, { delete: 3 }, { insert: "abcdef" }, { retain: 5 }, { insert: "!" }];
    expect(shiftTitleOffset(1, delta)).toBe(1);
    expect(shiftTitleOffset(4, delta)).toBe(2);
    expect(shiftTitleOffset(7, delta)).toBe(10);
  });
});

// @vitest-environment jsdom
import type { Editor, JSONContent } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import { pinBlock, pinPosition } from "./pins";
import { after, noteEditor, sharedNoteEditors } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

const line = (text: string): JSONContent => ({ type: "paragraph", content: [{ type: "text", text }] });
const blockAt = (editor: Editor, words: string) => after(editor, words) - words.length - 1;
const blockSize = (editor: Editor, words: string) => editor.state.doc.nodeAt(blockAt(editor, words))?.nodeSize ?? 0;
const textAt = (editor: Editor, pos: number | undefined) =>
  pos === undefined ? undefined : editor.state.doc.nodeAt(pos)?.textContent;

function deleteBlock(editor: Editor, words: string): void {
  const from = blockAt(editor, words);
  editor.commands.deleteRange({ from, to: from + blockSize(editor, words) });
}

describe("a pinned Block in a Note edited only here", () => {
  it("follows a Block that an edit above it moved, and stays on it while its own words change", () => {
    const { editor } = noteEditor([line("one"), line("two")]);
    const pin = pinBlock(editor, blockAt(editor, "two"));
    editor.commands.insertContentAt(0, line("zero"));
    editor.commands.insertContentAt(after(editor, "two"), "!");
    expect(textAt(editor, pin.at())).toBe("two!");
  });

  it("is lost once its Block is deleted or becomes another kind", () => {
    const { editor } = noteEditor([line("one"), line("two"), line("three")]);
    const deleted = pinBlock(editor, blockAt(editor, "two"));
    const restyled = pinBlock(editor, blockAt(editor, "three"));
    deleteBlock(editor, "two");
    editor.commands.setTextSelection(after(editor, "three"));
    editor.commands.setHeading({ level: 2 });
    expect(deleted.at()).toBeUndefined();
    expect(restyled.at()).toBeUndefined();
  });
});

describe("a pinned Block in a Note another Device edits too", () => {
  it("stays on its Block while the other Device types in it or adds lines above it", () => {
    const { mine, theirs } = sharedNoteEditors([line("one"), line("two")]);
    const pin = pinBlock(mine, blockAt(mine, "two"));
    theirs.commands.insertContentAt(after(theirs, "two"), " more");
    theirs.commands.insertContentAt(after(theirs, "one"), " and");
    theirs.commands.insertContentAt(0, line("zero"));
    expect(textAt(mine, pin.at())).toBe("two more");

    mine.commands.insertContentAt(after(mine, "two more"), "!");
    expect(textAt(mine, pin.at())).toBe("two more!");
  });

  it("is lost once the other Device deletes its Block", () => {
    const { mine, theirs } = sharedNoteEditors([line("one"), line("two"), line("three")]);
    const pin = pinBlock(mine, blockAt(mine, "two"));
    deleteBlock(theirs, "two");
    expect(pin.at()).toBeUndefined();
  });
});

describe("a pinned spot", () => {
  it("stays in its line while the other Device edits the lines around it and the words before it", () => {
    const { mine, theirs } = sharedNoteEditors([line("one"), line("two"), line("three")]);
    const pin = pinPosition(mine, after(mine, "two"));
    theirs.commands.insertContentAt(after(theirs, "one"), " and");
    theirs.commands.insertContentAt(0, line("zero"));
    theirs.commands.insertContentAt(blockAt(theirs, "two") + 1, "the ");
    deleteBlock(theirs, "three");
    expect(pin.at()).toBe(after(mine, "the two"));
  });

  it("is lost once the other Device deletes its line, rather than landing in another", () => {
    const { mine, theirs } = sharedNoteEditors([line("one"), line("two"), line("three")]);
    const pin = pinPosition(mine, after(mine, "tw"));
    deleteBlock(theirs, "two");
    expect(pin.at()).toBeUndefined();
  });

  it("is lost once its line is deleted here", () => {
    const { editor } = noteEditor([line("one"), line("two"), line("three")]);
    const pin = pinPosition(editor, after(editor, "tw"));
    deleteBlock(editor, "two");
    expect(pin.at()).toBeUndefined();
  });
});

describe("a pin in a new Note, whose first line Yjs does not hold until the first edit", () => {
  it("finds the spot and its line again, through the edit that stores them", () => {
    const { mine } = sharedNoteEditors([]);
    const spot = pinPosition(mine, 1);
    const block = pinBlock(mine, 0);
    expect(spot.at()).toBe(1);
    expect(block.at()).toBe(0);

    mine.commands.insertContentAt(0, line("zero"));
    expect(textAt(mine, block.at())).toBe("");
    expect(spot.at()).toBe(blockAt(mine, "zero") + blockSize(mine, "zero") + 1);
  });
});

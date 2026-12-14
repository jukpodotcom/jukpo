// @vitest-environment jsdom
import type { Editor, JSONContent } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import { followBlock } from "./blocks";
import { after, noteEditor, paste } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

const line = (text: string): JSONContent => ({ type: "paragraph", content: [{ type: "text", text }] });
const callout = (...content: JSONContent[]): JSONContent => ({ type: "callout", content });
const table = (cell: JSONContent): JSONContent => ({
  type: "table",
  content: [{ type: "tableRow", content: [{ type: "tableCell", content: [cell] }] }],
});

// A Callout between two lines, so the paste brings the whole box rather than only its words.
const boxedCallout = '<p>a</p><div data-type="callout"><p>tip</p></div><p>b</p>';

function count(editor: Editor, type: string): number {
  let found = 0;
  editor.state.doc.descendants((node) => {
    if (node.type.name === type) found++;
  });
  return found;
}

describe("boxes", () => {
  it("never holds a Callout or Table in a table cell, or a Callout in a Callout", () => {
    const { editor } = noteEditor([line("x")]);
    const valid = (json: JSONContent) => () => editor.schema.nodeFromJSON(json).check();
    expect(valid(table(callout(line("tip"))))).toThrow();
    expect(valid(table(table(line("inner"))))).toThrow();
    expect(valid(callout(callout(line("tip"))))).toThrow();
    expect(valid(callout(table(line("cell"))))).not.toThrow();
  });

  it("keeps what a Callout or Table pasted as HTML into a table cell held, without its box", () => {
    const { editor } = noteEditor([table(line("cell"))]);
    editor.commands.setTextSelection(after(editor, "cell"));
    paste(editor, "a tip b", boxedCallout);
    expect(count(editor, "callout")).toBe(0);
    expect(count(editor, "blockquote")).toBe(0);
    expect(editor.state.doc.textContent).toContain("tip");
    // Pasted cells fill the cells they land on, as in a spreadsheet.
    paste(editor, "inner", "<table><tr><td><p>inner</p></td></tr></table>");
    expect(count(editor, "table")).toBe(1);
    expect(editor.state.doc.textContent).toContain("inner");
  });

  it("keeps what a Callout pasted as HTML into a Callout held, without its box", () => {
    const { editor } = noteEditor([callout(line("outer"))]);
    editor.commands.setTextSelection(after(editor, "outer"));
    paste(editor, "a tip b", boxedCallout);
    expect(count(editor, "callout")).toBe(1);
    expect(count(editor, "blockquote")).toBe(0);
    expect(editor.state.doc.textContent).toContain("tip");
  });

  it("keeps what a pasted Table's cells held in a box, without the box or a quote around it", () => {
    const { editor } = noteEditor([line("x")]);
    editor.commands.setTextSelection(after(editor, "x"));
    paste(
      editor,
      "a tip b",
      '<p>a</p><table><tr><td><div data-type="callout"><p>tip</p></div><table><tr><td><p>inner</p></td></tr>' +
        "</table></td></tr></table><p>b</p>",
    );
    expect(count(editor, "table")).toBe(1);
    expect(count(editor, "callout")).toBe(0);
    expect(count(editor, "blockquote")).toBe(0);
    expect(editor.state.doc.textContent).toContain("tip");
    expect(editor.state.doc.textContent).toContain("inner");
  });

  it("keeps a quote the writer pasted around a box, without the box", () => {
    const { editor } = noteEditor([callout(line("outer"))]);
    editor.commands.setTextSelection(after(editor, "outer"));
    paste(
      editor,
      "a said tip b",
      '<p>a</p><blockquote><p>said</p><div data-type="callout"><p>tip</p></div></blockquote><p>b</p>',
    );
    expect(count(editor, "callout")).toBe(1);
    expect(count(editor, "blockquote")).toBe(1);
    expect(editor.state.doc.textContent).toContain("tip");
  });

  it("keeps what a Callout or Table pasted as Markdown into a table cell held, without its box", () => {
    const { editor } = noteEditor([table(line("cell"))]);
    editor.commands.setTextSelection(after(editor, "cell"));
    paste(editor, "> [!TIP]\n> tip");
    paste(editor, "| A |\n| - |\n| inner |");
    expect(count(editor, "table")).toBe(1);
    expect(count(editor, "callout")).toBe(0);
    expect(editor.state.doc.textContent).toContain("tip");
    expect(editor.state.doc.textContent).toContain("inner");
  });

  it("keeps what a Callout pasted as Markdown into a Callout held, without its box", () => {
    const { editor } = noteEditor([callout(line("outer"))]);
    editor.commands.setTextSelection(after(editor, "outer"));
    paste(editor, "> [!NOTE]\n> tip\n\n| A |\n| - |\n| 1 |");
    expect(count(editor, "callout")).toBe(1);
    expect(count(editor, "table")).toBe(1);
    expect(editor.state.doc.textContent).toContain("tip");
  });
});

describe("followBlock", () => {
  const blockAt = (editor: Editor, words: string) => after(editor, words) - words.length - 1;

  it("follows a Block that an edit above it moved", () => {
    const { editor } = noteEditor([line("one"), line("two")]);
    const two = blockAt(editor, "two");
    const tr = editor.state.tr.insert(0, editor.schema.node("paragraph", null, editor.schema.text("zero")));
    expect(followBlock(tr, two)).toBe(two + 6);
    expect(tr.doc.nodeAt(two + 6)?.textContent).toBe("two");
  });

  it("stays on a Block whose own words changed", () => {
    const { editor } = noteEditor([line("one"), line("two")]);
    const two = blockAt(editor, "two");
    expect(followBlock(editor.state.tr.insertText("!", after(editor, "two")), two)).toBe(two);
  });

  it("loses a Block that was deleted or became another kind", () => {
    const { editor } = noteEditor([line("one"), line("two")]);
    const two = blockAt(editor, "two");
    const size = editor.state.doc.nodeAt(two)?.nodeSize ?? 0;
    expect(followBlock(editor.state.tr.delete(two, two + size), two)).toBeUndefined();
    expect(
      followBlock(editor.state.tr.setNodeMarkup(two, editor.schema.nodes.heading, { level: 2 }), two),
    ).toBeUndefined();
  });
});

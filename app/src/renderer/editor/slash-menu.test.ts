// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { lucideIconOf } from "../icon-catalog";
import { calloutTypeIcons } from "./callout";
import { insertableBlocks, matchSlashItems, textStyles, textStylesAt, turnInto } from "./slash-menu";
import { after, noteEditor } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

type Place = { isActive: (name: string) => boolean };
const inBody: Place = { isActive: () => false };
const inTable: Place = { isActive: (name) => name === "table" };
const inCallout: Place = { isActive: (name) => name === "callout" };
const inCodeBlock: Place = { isActive: (name) => name === "codeBlock" };
const labels = (query: string, at: Place = inBody) => matchSlashItems(query, at).map((item) => item.label);

describe("matchSlashItems", () => {
  it("lists every block in menu order for no words", () => {
    expect(labels("")).toEqual([
      "Text",
      "Heading 1",
      "Heading 2",
      "Heading 3",
      "Heading 4",
      "Heading 5",
      "Heading 6",
      "Bullet list",
      "Numbered list",
      "Checklist",
      "Quote",
      "Callout",
      "Toggle",
      "Code block",
      "Table",
      "Divider",
      "Math block",
      "Mermaid diagram",
      "Query block",
      "Base",
      "Footnote",
      "Hidden comment",
      "Page",
      "Image",
      "Image link",
      "File",
    ]);
  });

  it("offers no Callout, toggle, or Table inside a table cell", () => {
    expect(labels("", inTable)).not.toContain("Callout");
    expect(labels("", inTable)).not.toContain("Toggle");
    expect(labels("", inTable)).not.toContain("Table");
    expect(labels("call", inTable)).toEqual([]);
    expect(labels("heading 6", inTable)).toEqual(["Heading 6"]);
    expect(labels("footnote", inTable)).toEqual(["Footnote"]);
  });

  it("offers every box inside a Callout", () => {
    expect(labels("", inCallout)).toContain("Callout");
    expect(labels("", inCallout)).toContain("Toggle");
    expect(labels("", inCallout)).toContain("Table");
  });

  it("offers no footnote inside a code block, whose plain text cannot hold it", () => {
    expect(labels("footnote", inCodeBlock)).toEqual([]);
  });

  it("no longer offers video embeds", () => {
    expect(labels("video")).toEqual([]);
    expect(labels("youtube")).toEqual([]);
  });

  it("finds blocks by label or keyword, ignoring case", () => {
    expect(labels("CALL")).toEqual(["Callout"]);
    expect(labels("hr")).toEqual(["Divider"]);
    expect(labels("todo")).toEqual(["Checklist"]);
    expect(labels("details")).toEqual(["Toggle"]);
    expect(labels("%%")).toEqual(["Hidden comment"]);
    expect(labels("latex")).toEqual(["Math block"]);
    expect(labels("flowchart")).toEqual(["Mermaid diagram"]);
  });

  it("needs every word to match", () => {
    expect(labels("heading 2")).toEqual(["Heading 2"]);
    expect(labels("image web")).toEqual(["Image link"]);
    expect(labels("nothing like this")).toEqual([]);
  });

  it("draws every row and style with an icon the catalog knows", () => {
    for (const item of matchSlashItems("", inBody)) expect(lucideIconOf(item.icon), item.label).toBeDefined();
    for (const style of textStyles) expect(lucideIconOf(style.icon), style.label).toBeDefined();
    for (const [type, icon] of Object.entries(calloutTypeIcons)) expect(lucideIconOf(icon), type).toBeDefined();
  });
});

describe("turning Blocks into another style", () => {
  const styles = (at: Place) => textStylesAt(at).map((style) => style.label);

  it("offers no Callout or toggle inside a table, but both inside a Callout", () => {
    expect(styles(inBody)).toContain("Callout");
    expect(styles(inTable)).not.toContain("Callout");
    expect(styles(inTable)).not.toContain("Toggle");
    expect(styles(inCallout)).toContain("Callout");
    expect(styles(inCallout)).toContain("Toggle");
    expect(styles(inTable)).toContain("Quote");
  });

  it("leaves a list in a table cell as it was when asked to make it a Callout", () => {
    const item = { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] };
    const list = { type: "bulletList", content: [item] };
    const cell = { type: "tableCell", content: [list] };
    const { editor } = noteEditor([{ type: "table", content: [{ type: "tableRow", content: [cell] }] }]);
    editor.commands.setTextSelection(after(editor, "one"));
    const before = editor.getJSON();
    const callout = textStyles.find((style) => style.label === "Callout");
    if (callout === undefined) throw new Error("No Callout style.");
    turnInto(editor, callout);
    expect(editor.getJSON()).toEqual(before);
  });
});

describe("insertableBlocks", () => {
  const insertable = (at: Place) => insertableBlocks(at).map((item) => item.label);

  it("offers the Blocks the formatting toolbar cannot add, in menu order", () => {
    expect(insertable(inBody)).toEqual([
      "Callout",
      "Toggle",
      "Table",
      "Divider",
      "Math block",
      "Mermaid diagram",
      "Query block",
      "Base",
      "Footnote",
      "Hidden comment",
      "Page",
      "Image",
      "Image link",
      "File",
    ]);
  });

  it("offers no Callout, toggle, or Table inside a table cell", () => {
    expect(insertable(inTable)).toEqual([
      "Divider",
      "Math block",
      "Mermaid diagram",
      "Query block",
      "Base",
      "Footnote",
      "Hidden comment",
      "Page",
      "Image",
      "Image link",
      "File",
    ]);
  });

  it("offers no Page or footnote inside a code block, whose plain text cannot hold either", () => {
    expect(insertable(inCodeBlock)).toEqual([
      "Callout",
      "Toggle",
      "Table",
      "Divider",
      "Math block",
      "Mermaid diagram",
      "Query block",
      "Base",
      "Hidden comment",
      "Image",
      "Image link",
      "File",
    ]);
  });
});

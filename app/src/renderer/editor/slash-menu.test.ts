import { describe, expect, it } from "vitest";
import { lucideIconOf } from "../icon-catalog";
import { matchSlashItems, textStyles } from "./slash-menu";

type Place = { isActive: (name: string) => boolean };
const inBody: Place = { isActive: () => false };
const inTable: Place = { isActive: (name) => name === "table" };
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
      "Code block",
      "Table",
      "Divider",
      "Page",
      "Image",
      "Image link",
      "File",
    ]);
  });

  it("offers no Callout or Table inside a table cell", () => {
    expect(labels("", inTable)).not.toContain("Callout");
    expect(labels("", inTable)).not.toContain("Table");
    expect(labels("call", inTable)).toEqual([]);
    expect(labels("heading 6", inTable)).toEqual(["Heading 6"]);
  });

  it("no longer offers video embeds", () => {
    expect(labels("video")).toEqual([]);
    expect(labels("youtube")).toEqual([]);
  });

  it("finds blocks by label or keyword, ignoring case", () => {
    expect(labels("CALL")).toEqual(["Callout"]);
    expect(labels("hr")).toEqual(["Divider"]);
    expect(labels("todo")).toEqual(["Checklist"]);
  });

  it("needs every word to match", () => {
    expect(labels("heading 2")).toEqual(["Heading 2"]);
    expect(labels("image web")).toEqual(["Image link"]);
    expect(labels("nothing like this")).toEqual([]);
  });

  it("draws every row and style with an icon the catalog knows", () => {
    for (const item of matchSlashItems("", inBody)) expect(lucideIconOf(item.icon), item.label).toBeDefined();
    for (const style of textStyles) expect(lucideIconOf(style.icon), style.label).toBeDefined();
  });
});

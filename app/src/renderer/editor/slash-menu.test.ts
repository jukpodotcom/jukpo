import { describe, expect, it } from "vitest";
import { lucideIconOf } from "../icon-catalog";
import { matchSlashItems, textStyles } from "./slash-menu";

const labels = (query: string) => matchSlashItems(query).map((item) => item.label);

describe("matchSlashItems", () => {
  it("lists every block in menu order for no words", () => {
    expect(labels("")).toEqual([
      "Text",
      "Heading 1",
      "Heading 2",
      "Heading 3",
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
      "Video",
      "File",
    ]);
  });

  it("finds blocks by label or keyword, ignoring case", () => {
    expect(labels("CALL")).toEqual(["Callout"]);
    expect(labels("youtube")).toEqual(["Video"]);
    expect(labels("hr")).toEqual(["Divider"]);
    expect(labels("todo")).toEqual(["Checklist"]);
  });

  it("needs every word to match", () => {
    expect(labels("heading 2")).toEqual(["Heading 2"]);
    expect(labels("image web")).toEqual(["Image link"]);
    expect(labels("nothing like this")).toEqual([]);
  });

  it("draws every row and style with an icon the catalog knows", () => {
    for (const item of matchSlashItems("")) expect(lucideIconOf(item.icon), item.label).toBeDefined();
    for (const style of textStyles) expect(lucideIconOf(style.icon), style.label).toBeDefined();
  });
});

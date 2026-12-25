import { describe, expect, it } from "vitest";
import { emptyNoteState, NoteDoc } from "./note-doc";
import {
  collectBlockIds,
  collectHeadings,
  extractBlockById,
  extractSectionBlocks,
  extractTrailingBlockId,
  formatEmbedMarkdown,
  formatWikilinkMarkdown,
  isValidBlockId,
  normalizeHeadingText,
  noteLinkDisplayText,
  parseWikilink,
  wikilinkAnchorOf,
  wikilinkAttrsOf,
} from "./wikilinks";

describe("wikilinks", () => {
  it("parses page, alias, heading, same-page heading, and block-id wikilinks", () => {
    expect(parseWikilink("Roadmap")).toEqual({ target: "Roadmap", alias: null, heading: null, blockId: null });
    expect(parseWikilink("Roadmap|Q4 Plan")).toEqual({
      target: "Roadmap",
      alias: "Q4 Plan",
      heading: null,
      blockId: null,
    });
    expect(parseWikilink("Roadmap#Milestones")).toEqual({
      target: "Roadmap",
      alias: null,
      heading: "Milestones",
      blockId: null,
    });
    expect(parseWikilink("Roadmap#Milestones|Next Steps")).toEqual({
      target: "Roadmap",
      alias: "Next Steps",
      heading: "Milestones",
      blockId: null,
    });
    expect(parseWikilink("#Overview")).toEqual({ target: null, alias: null, heading: "Overview", blockId: null });
    expect(parseWikilink("#Overview|Top")).toEqual({ target: null, alias: "Top", heading: "Overview", blockId: null });
    expect(parseWikilink("Roadmap#^dec-1")).toEqual({
      target: "Roadmap",
      alias: null,
      heading: null,
      blockId: "dec-1",
    });
    expect(parseWikilink("#^dec-1|Decision")).toEqual({
      target: null,
      alias: "Decision",
      heading: null,
      blockId: "dec-1",
    });
  });

  it("rejects empty, multiline, nested-bracket, or malformed block-id wikilinks", () => {
    expect(parseWikilink("")).toBeUndefined();
    expect(parseWikilink("   ")).toBeUndefined();
    expect(parseWikilink("|alias")).toBeUndefined();
    expect(parseWikilink("Page#")).toBeUndefined();
    expect(parseWikilink("#")).toBeUndefined();
    expect(parseWikilink("Page#^")).toBeUndefined();
    expect(parseWikilink("Page#^bad id")).toBeUndefined();
    expect(parseWikilink("Page#^bad_id")).toBeUndefined();
    expect(parseWikilink("Line1\nLine2")).toBeUndefined();
    expect(parseWikilink("Nested[bracket]")).toBeUndefined();
  });

  it("validates and extracts trailing block IDs", () => {
    expect(isValidBlockId("abc-123")).toBe(true);
    expect(isValidBlockId("bad id")).toBe(false);
    expect(isValidBlockId("")).toBe(false);
    expect(extractTrailingBlockId("Key decision ^dec-1")).toEqual({ text: "Key decision", blockId: "dec-1" });
    expect(extractTrailingBlockId("^solo-id")).toEqual({ text: "", blockId: "solo-id" });
    expect(extractTrailingBlockId("not^attached")).toBeUndefined();
    expect(extractTrailingBlockId("plain paragraph")).toBeUndefined();
    expect(normalizeHeadingText("  My   Heading ^h-1 ")).toBe("my heading");
  });

  it("formats display labels and Obsidian Markdown syntax", () => {
    const cross = wikilinkAttrsOf({ note: "id-1", heading: "Intro", alias: null });
    expect(noteLinkDisplayText(cross, "Guide")).toBe("Guide › Intro");
    expect(wikilinkAnchorOf(cross)).toEqual({ heading: "Intro" });
    expect(formatWikilinkMarkdown("Guide", cross)).toBe("[[Guide#Intro]]");

    const aliased = wikilinkAttrsOf({ note: "id-1", blockId: "b-2", alias: "See here" });
    expect(noteLinkDisplayText(aliased, "Guide")).toBe("See here");
    expect(wikilinkAnchorOf(aliased)).toEqual({ blockId: "b-2" });
    expect(formatWikilinkMarkdown("Guide", aliased)).toBe("[[Guide#^b-2|See here]]");

    const samePage = wikilinkAttrsOf({ note: null, heading: "Summary" });
    expect(noteLinkDisplayText(samePage, undefined)).toBe("#Summary");
    expect(formatWikilinkMarkdown(null, samePage)).toBe("[[#Summary]]");

    // Characters stripped from heading/alias must not leave trailing `#` or `|`.
    expect(formatWikilinkMarkdown("Guide", { heading: "###", alias: "|||" })).toBe("[[Guide]]");
    expect(formatWikilinkMarkdown(null, { heading: "###" })).toBe("");
  });

  it("collects headings and block IDs while skipping hidden comments and code blocks", () => {
    const blocks = [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Intro ^h1" }] },
      { type: "paragraph", content: [{ type: "text", text: "Important note ^key-1" }] },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Code " },
          { type: "text", text: "^code-inline", marks: [{ type: "code" }] },
        ],
      },
      { type: "codeBlock", content: [{ type: "text", text: "not a block ^code-id" }] },
      {
        type: "hiddenCommentBlock",
        content: [{ type: "paragraph", content: [{ type: "text", text: "secret ^hid" }] }],
      },
      {
        type: "callout",
        attrs: { calloutType: "note", title: "Tip" },
        content: [
          { type: "paragraph" },
          { type: "paragraph", content: [{ type: "text", text: "First inside callout ^cal-1" }] },
          { type: "codeBlock", content: [{ type: "text", text: "code inside callout ^cal-code" }] },
          { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Nested" }] },
          { type: "paragraph", content: [{ type: "text", text: "Duplicate ^KEY-1" }] },
        ],
      },
    ];
    expect(collectHeadings(blocks)).toEqual([
      { text: "Intro", level: 1, index: 0 },
      { text: "Nested", level: 2, index: 1 },
    ]);
    expect(collectBlockIds(blocks)).toEqual([
      { blockId: "h1", preview: "Intro", blockIndex: 0 },
      { blockId: "key-1", preview: "Important note", blockIndex: 1 },
      { blockId: "cal-1", preview: "First inside callout", blockIndex: 4 },
    ]);
  });

  it("indexes wikilink aliases and anchors in searchText while excluding same-page links from linkedNotes", () => {
    const doc = new NoteDoc(emptyNoteState);
    doc.replaceSnapshot({
      title: "Current",
      properties: [],
      blocks: [
        {
          type: "paragraph",
          content: [
            { type: "noteMention", attrs: { note: "target-1", alias: "Custom Alias", heading: "Details" } },
            { type: "text", text: " and " },
            { type: "noteMention", attrs: { note: null, heading: "Local Section" } },
          ],
        },
      ],
    });
    expect([...doc.linkedNotes]).toEqual(["target-1"]);
    const searchable = doc.searchText((id) => (id === "target-1" ? "Target Page" : undefined));
    expect(searchable).toContain("Custom Alias");
    expect(searchable).toContain("Target Page");
    expect(searchable).toContain("Details");
    expect(searchable).toContain("Local Section");
    doc.destroy();
  });

  it("formats transclusion embeds and extracts heading sections and block IDs", () => {
    expect(formatEmbedMarkdown("Roadmap", {})).toBe("![[Roadmap]]");
    expect(formatEmbedMarkdown("Roadmap", { heading: "Milestones" })).toBe("![[Roadmap#Milestones]]");
    expect(formatEmbedMarkdown("Roadmap", { blockId: "key-1" })).toBe("![[Roadmap#^key-1]]");
    expect(formatEmbedMarkdown(null, { heading: "Local" })).toBe("![[#Local]]");
    expect(formatEmbedMarkdown(null, { blockId: "b1" })).toBe("![[#^b1]]");
    expect(formatEmbedMarkdown(null, {})).toBe("");

    const blocks = [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Top" }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Architecture ^arch-h" }] },
      { type: "paragraph", content: [{ type: "text", text: "Overview text" }] },
      { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Storage" }] },
      { type: "paragraph", content: [{ type: "text", text: "Use SQLite ^sqlite-id" }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Next Section" }] },
      { type: "codeBlock", content: [{ type: "text", text: "ignored ^code-id" }] },
      {
        type: "hiddenCommentBlock",
        content: [{ type: "paragraph", content: [{ type: "text", text: "secret ^hid" }] }],
      },
    ];

    const archSection = extractSectionBlocks(blocks, "architecture");
    expect(archSection?.map((b) => b.type)).toEqual(["heading", "paragraph", "heading", "paragraph"]);
    const storageSection = extractSectionBlocks(blocks, "Storage");
    expect(storageSection?.map((b) => b.type)).toEqual(["heading", "paragraph"]);
    expect(extractSectionBlocks(blocks, "Missing")).toBeUndefined();

    expect(extractBlockById(blocks, "sqlite-id")).toEqual(blocks[4]);
    expect(extractBlockById(blocks, "SQLITE-ID")).toEqual(blocks[4]);
    expect(extractBlockById(blocks, "code-id")).toBeUndefined();
    expect(extractBlockById(blocks, "hid")).toBeUndefined();
    expect(extractBlockById(blocks, "missing")).toBeUndefined();
  });

  it("tracks embedded Pages in NoteDoc.linkedNotes", () => {
    const doc = new NoteDoc(emptyNoteState);
    doc.replaceSnapshot({
      title: "Host",
      properties: [],
      blocks: [
        { type: "noteEmbed", attrs: { note: "embed-target-1", heading: "Summary" } },
        { type: "noteEmbed", attrs: { note: null, blockId: "local-1" } },
      ],
    });
    expect([...doc.linkedNotes]).toEqual(["embed-target-1"]);
    doc.destroy();
  });
});

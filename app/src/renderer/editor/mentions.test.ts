// @vitest-environment jsdom
import type { JSONContent } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import type { NoteSummary } from "../../bridge";
import { matchMentions, type MentionSources } from "./mentions";
import { after, noteEditor, noteSummary } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

const note = (id: string, title: string, updatedAt: number): NoteSummary => ({
  id,
  spaceId: "space",
  parentId: null,
  title,
  icon: null,
  createdAt: null,
  updatedAt,
});

const sources: MentionSources = {
  notes: [note("self", "Launch plan", 3), note("trip", "Trip to Lisbon", 1), note("plan", "Plan B", 2)],
  self: "self",
  selfAnchors: {
    headings: [
      { text: "Goals", level: 2, index: 0 },
      { text: "Risks", level: 2, index: 1 },
    ],
    blockIds: [{ blockId: "dec-1", preview: "Ship Friday", blockIndex: 1 }],
  },
};

const rows = (query: string) => matchMentions(query, sources).map((item) => item.label);

describe("matchMentions", () => {
  it("lists other Notes newest first when query is empty", () => {
    expect(rows("")).toEqual(["Plan B", "Trip to Lisbon"]);
  });

  it("leaves out the Note being edited", () => {
    expect(rows("launch")).toEqual([]);
  });

  it("ranks prefix matches before word-start and substring matches", () => {
    expect(rows("l")).toEqual(["Trip to Lisbon", "Plan B"]);
    expect(rows("pl")).toEqual(["Plan B"]);
  });

  it("links a Note by its ID", () => {
    const [linked] = matchMentions("lisbon", sources);
    expect(linked).toMatchObject({ kind: "note", noteId: "trip", alias: null });
  });

  it("matches same-page headings, block IDs, cross-page anchors, and aliases", () => {
    expect(matchMentions("#go", sources)).toEqual([
      {
        kind: "heading",
        section: "Headings",
        noteId: null,
        heading: "Goals",
        alias: null,
        label: "Goals",
        icon: "hash",
      },
    ]);
    expect(matchMentions("#^dec", sources)).toEqual([
      {
        kind: "block",
        section: "Blocks",
        noteId: null,
        blockId: "dec-1",
        alias: null,
        label: "^dec-1 — Ship Friday",
        icon: "hash",
      },
    ]);
    expect(matchMentions("plan|Backup", sources)).toEqual([
      { kind: "note", section: "Pages", noteId: "plan", alias: "Backup", label: "Plan B", icon: "file-text" },
    ]);
    expect(
      matchMentions("Plan B#intro|Read", sources, {
        headings: [{ text: "Introduction", level: 1, index: 0 }],
        blockIds: [],
      }),
    ).toEqual([
      {
        kind: "heading",
        section: "Headings",
        noteId: "plan",
        heading: "Introduction",
        alias: "Read",
        label: "Introduction",
        icon: "hash",
      },
    ]);
  });
});

describe("MentionMenu", () => {
  const mention = (id: string) => ({
    type: "noteMention",
    attrs: { note: id, alias: null, heading: null, blockId: null },
  });

  // Types "[[" after "x " in a line holding `rest` too, and picks "Plan B".
  async function linked(...rest: JSONContent[]): Promise<JSONContent[]> {
    const { editor, menu } = noteEditor(
      [{ type: "paragraph", content: [{ type: "text", text: "x " }, ...rest] }],
      [noteSummary("plan", "Plan B"), noteSummary("trip", "Trip")],
    );
    editor.chain().setTextSelection(after(editor, "x ")).insertContent("[[").run();
    await vi.waitFor(() => expect(menu()?.labels).toContain("Plan B"));
    menu()?.pick("Plan B");
    return editor.getJSON().content?.[0]?.content ?? [];
  }

  it("keeps a Note link straight after the cursor", async () => {
    expect(await linked(mention("trip"), { type: "text", text: " tail" })).toEqual([
      { type: "text", text: "x " },
      mention("plan"),
      { type: "text", text: " " },
      mention("trip"),
      { type: "text", text: " tail" },
    ]);
  });

  it("keeps a line break straight after the cursor", async () => {
    expect(await linked({ type: "hardBreak" }, { type: "text", text: " tail" })).toEqual([
      { type: "text", text: "x " },
      mention("plan"),
      { type: "text", text: " " },
      { type: "hardBreak" },
      { type: "text", text: " tail" },
    ]);
  });

  it('consumes the closing "]]" typed after the cursor', async () => {
    expect(await linked({ type: "text", text: "]] tail" })).toEqual([
      { type: "text", text: "x " },
      mention("plan"),
      { type: "text", text: "  tail" },
    ]);
  });
});

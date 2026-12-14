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
    expect(linked).toMatchObject({ kind: "note", noteId: "trip" });
  });
});

describe("MentionMenu", () => {
  const mention = (id: string) => ({ type: "noteMention", attrs: { note: id } });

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

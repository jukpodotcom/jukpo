// @vitest-environment jsdom
import type { Editor, JSONContent } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import { after, noteEditor, noteSummary, paste, sharedNoteEditors, spaceId } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

const planId = "3b9f2c1e-8d4a-4f6b-9c2d-1e5f7a8b9c0d";
const otherSpaceId = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const text = (words: string): JSONContent => ({ type: "text", text: words });
const line = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });
const mention = (note: string): JSONContent => ({ type: "noteMention", attrs: { note } });

const firstLine = (editor: Editor): JSONContent[] => editor.getJSON().content?.[0]?.content ?? [];

const linkHtml = (note: string, space: string | null) =>
  `<p>See <span data-type="note-mention" data-note="${note}"${space === null ? "" : ` data-space="${space}"`}>` +
  "Plan B</span> soon</p>";

describe("pasting a Note link", () => {
  function pasted(html: string): Editor {
    const { editor } = noteEditor([line(text("x"))], [noteSummary(planId, "Plan B")]);
    editor.commands.setTextSelection(after(editor, "x"));
    paste(editor, "See Plan B soon", html);
    return editor;
  }

  it("copies a link with its Space and the title it shows, and pastes it back as a link", () => {
    const { editor } = noteEditor([line(text("See "), mention(planId))], [noteSummary(planId, "Plan B")]);
    const html = editor.getHTML();
    expect(html).toContain(`data-note="${planId}"`);
    expect(html).toContain(`data-space="${spaceId}"`);
    expect(html).toContain(">Plan B</span>");
    expect(firstLine(pasted(html))).toContainEqual(mention(planId));
  });

  it("pastes a link to a Note in this Space as a link", () => {
    expect(firstLine(pasted(linkHtml(planId, spaceId)))).toEqual([text("xSee "), mention(planId), text(" soon")]);
  });

  it.each([
    ["another Space", linkHtml(planId, otherSpaceId)],
    ["no Space", linkHtml(planId, null)],
    ["no real Note", linkHtml("../../secret", spaceId)],
  ])("pastes a link into %s as the title's words", (_, html) => {
    expect(firstLine(pasted(html))).toEqual([text("xSee Plan B soon")]);
  });
});

describe("/page", () => {
  const pageId = "c4d5e6f7-a8b9-4c0d-9e1f-2a3b4c5d6e7f";

  it("links the new page where it was asked for, however the Note changed while it was made", async () => {
    let created: (id: string) => void = () => {};
    const opened: string[] = [];
    const { editor } = noteEditor([line(text("Before /page after"))], [], {
      createPage: () => new Promise((resolve) => (created = resolve)),
      open: (id) => opened.push(id),
    });
    const slash = after(editor, "Before ");
    editor
      .chain()
      .setTextSelection(slash + "/page".length)
      .deleteRange({ from: slash, to: slash + "/page".length })
      .addPage()
      .run();
    editor.commands.setTextSelection(after(editor, "after"));
    editor.commands.insertContent(" end");
    editor.commands.insertContentAt(1, "New ");

    created(pageId);
    await vi.waitFor(() => expect(opened).toEqual([pageId]));
    expect(firstLine(editor)).toEqual([text("New Before "), mention(pageId), text(" after end")]);
    expect(editor.state.selection.from).toBe(after(editor, "New "));
  });

  function pickPage(editor: Editor, words: string): void {
    const slash = after(editor, words);
    editor
      .chain()
      .setTextSelection(slash + "/page".length)
      .deleteRange({ from: slash, to: slash + "/page".length })
      .addPage()
      .run();
  }

  it("links the new page in its own line, however another Device changed the lines around it meanwhile", async () => {
    let created: (id: string) => void = () => {};
    const opened: string[] = [];
    const { mine, theirs } = sharedNoteEditors(
      [line(text("one")), line(text("Before /page after")), line(text("three"))],
      {
        createPage: () => new Promise((resolve) => (created = resolve)),
        open: (id) => opened.push(id),
      },
    );
    pickPage(mine, "Before ");
    theirs.commands.insertContentAt(after(theirs, "one"), " and more");
    theirs.commands.insertContentAt(0, line(text("zero")));
    theirs.commands.insertContentAt(after(theirs, "three"), "!");

    created(pageId);
    await vi.waitFor(() => expect(opened).toEqual([pageId]));
    const lines = theirs.getJSON().content?.map((block) => block.content ?? []);
    expect(lines).toEqual([
      [text("zero")],
      [text("one and more")],
      [text("Before "), mention(pageId), text(" after")],
      [text("three!")],
    ]);
  });

  it("links nothing once another Device deleted the line it was asked for in", async () => {
    let created: (id: string) => void = () => {};
    const opened: string[] = [];
    const { mine, theirs } = sharedNoteEditors(
      [line(text("one")), line(text("Before /page after")), line(text("three"))],
      {
        createPage: () => new Promise((resolve) => (created = resolve)),
        open: (id) => opened.push(id),
      },
    );
    pickPage(mine, "Before ");
    const gone = after(theirs, "Before  after") - "Before  after".length - 1;
    theirs.commands.deleteRange({ from: gone, to: gone + "Before  after".length + 2 });

    created(pageId);
    await vi.waitFor(() => expect(opened).toEqual([pageId]));
    expect(mine.getJSON().content?.map((block) => block.content ?? [])).toEqual([[text("one")], [text("three")]]);
  });
});

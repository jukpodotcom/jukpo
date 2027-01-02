// @vitest-environment jsdom
import { emptyNoteState, NoteDoc } from "@jukpo/core/note-doc";
import { Editor, type AnyExtension } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BaseQueryResponse, NoteSummary } from "../../bridge";
import type { BasePreviewOptions } from "./base-preview";
import { textBlocks } from "./blocks";
import { Media } from "./media";
import { NoteEmbeds, type AcquiredEmbedNote } from "./note-embeds";
import { noteSummary, spaceId, typeText } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

const HOST_ID = "22222222-2222-4222-8222-222222222222";
const TARGET_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_ID = "44444444-4444-4444-8444-444444444444";

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("NoteEmbeds", () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  function setup(initialNotes: NoteSummary[], docs: Map<string, NoteDoc>, base?: BasePreviewOptions) {
    let currentNotes = initialNotes;
    const watchers = new Set<() => void>();
    const open = vi.fn();
    const releases = vi.fn();

    const acquireNote = async (id: string): Promise<AcquiredEmbedNote | undefined> => {
      const doc = docs.get(id);
      if (doc === undefined) return undefined;
      return {
        doc,
        release: () => releases(id),
      };
    };

    const buildEmbeds = (selfNoteId: string, embedChain: readonly string[]): AnyExtension =>
      NoteEmbeds.configure({
        spaceId,
        selfNoteId,
        embedChain,
        notes: () => currentNotes,
        watchNotes: (redraw) => {
          watchers.add(redraw);
          return () => watchers.delete(redraw);
        },
        acquireNote,
        previewExtensions: (targetId, nextChain) => [
          ...textBlocks(() => {}),
          Media.configure({ note: { accountId: "account", spaceId, noteId: targetId } }),
          buildEmbeds(targetId, nextChain),
        ],
        open,
        ...(base !== undefined ? { base } : {}),
      });

    const host = document.createElement("div");
    document.body.append(host);
    const editor = new Editor({
      element: host,
      extensions: [
        ...textBlocks(() => {}),
        Media.configure({ note: { accountId: "account", spaceId, noteId: HOST_ID } }),
        buildEmbeds(HOST_ID, [HOST_ID]),
      ],
      content: { type: "doc", content: [{ type: "paragraph" }] },
    });
    cleanups.push(() => {
      if (!editor.isDestroyed) editor.destroy();
      host.remove();
    });

    return {
      editor,
      open,
      releases,
      setNotes(next: NoteSummary[]) {
        currentNotes = next;
        for (const redraw of watchers) redraw();
      },
    };
  }

  it("converts typed ![[Target]], renders live content, and updates when the target NoteDoc changes", async () => {
    const targetDoc = new NoteDoc(emptyNoteState);
    cleanups.push(() => targetDoc.destroy());
    targetDoc.replaceSnapshot({
      title: "Architecture",
      properties: [],
      blocks: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Storage" }] },
        { type: "paragraph", content: [{ type: "text", text: "Initial storage note ^key-1" }] },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Sync" }] },
        { type: "paragraph", content: [{ type: "text", text: "Yjs updates" }] },
      ],
    });

    const { editor, open, releases } = setup(
      [noteSummary(HOST_ID, "Host"), noteSummary(TARGET_ID, "Architecture")],
      new Map([[TARGET_ID, targetDoc]]),
    );

    editor.commands.focus("end");
    typeText(editor, "![[Architecture#Storage]]");
    await flush();

    const embed = editor.view.dom.querySelector<HTMLElement>("section.note-embed");
    expect(embed).not.toBeNull();
    expect(embed?.dataset.state).toBe("drawn");
    expect(embed?.querySelector(".note-embed-title")?.textContent).toBe("Architecture › Storage");
    expect(embed?.querySelector(".note-embed-content")?.textContent).toContain("Initial storage note");
    expect(embed?.querySelector(".note-embed-content")?.textContent).not.toContain("Yjs updates");

    // Live reactivity: mutating targetDoc updates the embedded preview without remounting.
    targetDoc.replaceSnapshot({
      title: "Architecture",
      properties: [],
      blocks: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Storage" }] },
        { type: "paragraph", content: [{ type: "text", text: "Updated SQLite note ^key-1" }] },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Sync" }] },
        { type: "paragraph", content: [{ type: "text", text: "Yjs updates" }] },
      ],
    });
    await flush();
    expect(embed?.querySelector(".note-embed-content")?.textContent).toContain("Updated SQLite note");

    // Clicking the embed header opens the target Page at the embedded heading anchor.
    embed?.querySelector<HTMLButtonElement>(".note-embed-title")?.click();
    expect(open).toHaveBeenCalledWith(TARGET_ID, "current", { heading: "Storage" });

    editor.destroy();
    expect(releases).toHaveBeenCalledWith(TARGET_ID);
  });

  it("renders a single block-ID embed and guards against circular embeds", async () => {
    const targetDoc = new NoteDoc(emptyNoteState);
    const otherDoc = new NoteDoc(emptyNoteState);
    cleanups.push(
      () => targetDoc.destroy(),
      () => otherDoc.destroy(),
    );
    targetDoc.replaceSnapshot({
      title: "Target",
      properties: [],
      blocks: [
        { type: "paragraph", content: [{ type: "text", text: "Only this block ^fact-1" }] },
        { type: "noteEmbed", attrs: { note: HOST_ID } },
      ],
    });
    otherDoc.replaceSnapshot({
      title: "Other",
      properties: [],
      blocks: [{ type: "noteEmbed", attrs: { note: TARGET_ID } }],
    });

    const { editor } = setup(
      [noteSummary(HOST_ID, "Host"), noteSummary(TARGET_ID, "Target"), noteSummary(OTHER_ID, "Other")],
      new Map([
        [TARGET_ID, targetDoc],
        [OTHER_ID, otherDoc],
      ]),
    );

    editor.commands.setContent({
      type: "doc",
      content: [
        { type: "noteEmbed", attrs: { note: TARGET_ID, blockId: "fact-1" } },
        { type: "noteEmbed", attrs: { note: HOST_ID } },
        { type: "noteEmbed", attrs: { note: TARGET_ID } },
      ],
    });
    await flush();

    const embeds = Array.from<HTMLElement>(editor.view.dom.querySelectorAll("section.note-embed"));
    // 0: block-ID embed; 1: direct self-embed (circular); 2: Target embed (contains nested Host embed = circular).
    expect(embeds[0]?.dataset.state).toBe("drawn");
    expect(embeds[0]?.querySelector(".note-embed-content")?.textContent).toContain("Only this block");

    expect(embeds[1]?.dataset.state).toBe("error");
    expect(embeds[1]?.querySelector(".note-embed-status")?.textContent).toBe("Circular embed.");

    const nestedCircular = embeds[2]?.querySelector<HTMLElement>("section.note-embed");
    expect(nestedCircular?.dataset.state).toBe("error");
    expect(nestedCircular?.querySelector(".note-embed-status")?.textContent).toBe("Circular embed.");
  });

  it("shows deleted and missing-anchor states cleanly", async () => {
    const targetDoc = new NoteDoc(emptyNoteState);
    cleanups.push(() => targetDoc.destroy());
    targetDoc.replaceSnapshot({
      title: "Target",
      properties: [],
      blocks: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }],
    });

    const { editor, setNotes } = setup(
      [noteSummary(HOST_ID, "Host"), noteSummary(TARGET_ID, "Target")],
      new Map([[TARGET_ID, targetDoc]]),
    );

    editor.commands.setContent({
      type: "doc",
      content: [
        { type: "noteEmbed", attrs: { note: TARGET_ID, heading: "Missing" } },
        { type: "noteEmbed", attrs: { note: TARGET_ID, blockId: "nope" } },
      ],
    });
    await flush();

    const embeds = Array.from<HTMLElement>(editor.view.dom.querySelectorAll("section.note-embed"));
    expect(embeds[0]?.querySelector(".note-embed-status")?.textContent).toBe("Heading not found.");
    expect(embeds[1]?.querySelector(".note-embed-status")?.textContent).toBe("Block ^nope not found.");

    // Removing the target Page switches both embeds to the deleted state.
    setNotes([noteSummary(HOST_ID, "Host")]);
    await flush();
    expect(embeds[0]?.dataset.state).toBe("error");
    expect(embeds[0]?.querySelector(".note-embed-status")?.textContent).toBe("Deleted page.");
    expect(embeds[0]?.querySelector<HTMLButtonElement>(".note-embed-title")?.disabled).toBe(true);
  });

  it("resolves nested same-page embeds against the embedded Page and catches section-to-whole cycles", async () => {
    const targetDoc = new NoteDoc(emptyNoteState);
    cleanups.push(() => targetDoc.destroy());
    targetDoc.replaceSnapshot({
      title: "Target",
      properties: [],
      blocks: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Intro" }] },
        { type: "noteEmbed", attrs: { note: null, blockId: "b-local" } },
        { type: "noteEmbed", attrs: { note: TARGET_ID } },
        { type: "paragraph", content: [{ type: "text", text: "From target ^b-local" }] },
      ],
    });

    const { editor, open } = setup(
      [noteSummary(HOST_ID, "Host"), noteSummary(TARGET_ID, "Target")],
      new Map([[TARGET_ID, targetDoc]]),
    );

    editor.commands.setContent({
      type: "doc",
      content: [{ type: "noteEmbed", attrs: { note: TARGET_ID, heading: "Intro" } }],
    });
    await flush();

    const outer = editor.view.dom.querySelector<HTMLElement>("section.note-embed");
    const nested = Array.from<HTMLElement>(outer?.querySelectorAll("section.note-embed") ?? []);
    // Nested `![[#^b-local]]` resolves against Target (not Host) and opens Target on click.
    expect(nested[0]?.dataset.state).toBe("drawn");
    expect(nested[0]?.querySelector(".note-embed-content")?.textContent).toContain("From target");
    nested[0]?.querySelector<HTMLButtonElement>(".note-embed-title")?.click();
    expect(open).toHaveBeenCalledWith(TARGET_ID, "current", { blockId: "b-local" });

    // Nested `![[Target]]` inside `![[Target#Intro]]` is immediately caught as a cycle.
    expect(nested[1]?.dataset.state).toBe("error");
    expect(nested[1]?.querySelector(".note-embed-status")?.textContent).toBe("Circular embed.");
  });

  it("transcludes a standalone Base with optional #ViewName and persists saved view tweaks", async () => {
    const baseDoc = new NoteDoc(emptyNoteState);
    baseDoc.setKind("base");
    baseDoc.setBaseYaml("views:\n  - type: table\n    name: All\n  - type: board\n    name: Active Board\n");

    const queries: { source: string; viewName: string | undefined }[] = [];
    const baseOptions: BasePreviewOptions = {
      query: async (source, viewName): Promise<BaseQueryResponse> => {
        queries.push({ source, viewName });
        return {
          ok: true,
          views: [
            { name: "All", type: "table" },
            { name: "Active Board", type: "board" },
          ],
          activeView:
            viewName === "Active Board" ? { name: "Active Board", type: "board" } : { name: "All", type: "table" },
          columns: [{ id: "file.name", label: "Page", editableKey: null }],
          rows: [
            {
              noteId: OTHER_ID,
              name: "Roadmap",
              folder: "Eng",
              cells: { "file.name": { kind: "string", value: "Roadmap" } },
              propertyTypes: {},
            },
          ],
          groupByProperty: null,
          totalMatched: 1,
        };
      },
      open: () => {},
      canEdit: () => true,
      editProperty: async () => {},
      watchChanges: () => () => {},
    };

    const baseSummary: NoteSummary = { ...noteSummary(TARGET_ID, "Projects"), kind: "base" };
    const { editor } = setup([noteSummary(HOST_ID, "Host"), baseSummary], new Map([[TARGET_ID, baseDoc]]), baseOptions);

    editor.commands.setContent({
      type: "doc",
      content: [{ type: "noteEmbed", attrs: { note: TARGET_ID, heading: "Active Board" } }],
    });
    await flush();
    await new Promise((resolve) => setTimeout(resolve, 250));

    const embed = editor.view.dom.querySelector<HTMLElement>("section.note-embed");
    expect(embed?.dataset.state).toBe("drawn");
    expect(embed?.querySelector(".base-preview")).not.toBeNull();
    expect(queries[0]?.viewName).toBe("Active Board");
    expect(embed?.querySelector(".base-board")).not.toBeNull();

    // Switching layout and clicking Save to view writes back to the standalone Base's Y.Text("base").
    embed?.querySelector<HTMLButtonElement>('button[aria-label="List"]')?.click();
    embed?.querySelector<HTMLButtonElement>("button.base-unsaved-save")?.click();
    expect(baseDoc.baseYaml).toContain("type: list");
  });
});

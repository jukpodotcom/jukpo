// A Desktop Note editor in a test DOM, with every Block, menu, paste, find, and comment span a Note has, and a
// clipboard to paste through as a writer would. Test files that use it mock `svelte` and `Icon.svelte`, which a test
// DOM cannot mount.
import { Editor, type JSONContent } from "@tiptap/core";
import { Collaboration } from "@tiptap/extension-collaboration";
import type { SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";
import { afterEach, vi } from "vitest";
import * as Y from "yjs";
import type { NoteSummary } from "../../bridge";
import { textBlocks } from "./blocks";
import { CommentAnchors } from "./comments";
import { FindInNote } from "./find-in-note";
import { MarkdownPaste } from "./markdown-paste";
import { Media, type MediaOptions } from "./media";
import { MentionMenu } from "./mentions";
import { NoteEmbeds } from "./note-embeds";
import { NoteLinks, type NoteLinkOptions } from "./note-links";
import { SlashMenu } from "./slash-menu";

export const spaceId = "6f1d2b9e-3c4a-4d5e-8f6a-7b8c9d0e1f2a";

// Each editor goes with its test, so nothing it schedules runs once the test DOM is gone.
const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) {
    if (editor.isDestroyed) continue;
    editor.view.dom.parentElement?.remove();
    editor.destroy();
  }
});

/** The "/" or "[[" menu showing, if any. */
export type OpenMenu = { name: "slash" | "mention"; labels: string[]; pick: (label: string) => void };

/** A Note summary titled `title`, for the editor's link titles and "[[" menu. */
export function noteSummary(id: string, title: string): NoteSummary {
  return { id, spaceId, parentId: null, title, icon: null, createdAt: null, updatedAt: 1 };
}

function menuRender<Item extends { label: string }>(
  name: OpenMenu["name"],
  shown: (menu: OpenMenu | undefined) => void,
): SuggestionOptions<Item>["render"] {
  const show = (props: SuggestionProps<Item>) =>
    shown({
      name,
      labels: props.items.map((item) => item.label),
      pick: (label) => {
        const item = props.items.find((each) => each.label === label);
        if (item !== undefined) props.command(item);
      },
    });
  return () => ({ onStart: show, onUpdate: show, onExit: () => shown(undefined) });
}

/**
 * An editor holding `content`, editing the Note "self" in a Space with `notes`, its links doing what `links` says and
 * its files kept as `media` says.
 */
export function noteEditor(
  content: JSONContent[],
  notes: readonly NoteSummary[] = [],
  links: Partial<Pick<NoteLinkOptions, "createPage" | "open">> = {},
  media: Partial<Pick<MediaOptions, "attachments" | "watchNotes" | "askImageLink">> = {},
) {
  return buildEditor({ type: "doc", content }, notes, links, media);
}

/**
 * Two Devices' editors of one Note holding `content`, their Yjs documents passing each change to the other at once.
 * `mine` edits the Note as `noteEditor`'s does, with `links`, `media`, and `menu`; `theirs` stands in for the other
 * Device.
 */
export function sharedNoteEditors(
  content: JSONContent[],
  links: Partial<Pick<NoteLinkOptions, "createPage" | "open">> = {},
  media: Partial<Pick<MediaOptions, "attachments" | "watchNotes" | "askImageLink">> = {},
) {
  const [myDoc, theirDoc] = [new Y.Doc(), new Y.Doc()];
  const relay = (from: Y.Doc, to: Y.Doc) =>
    from.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== relay) Y.applyUpdate(to, update, relay);
    });
  relay(myDoc, theirDoc);
  relay(theirDoc, myDoc);
  const { editor: mine, menu } = buildEditor(myDoc.getXmlFragment("body"), [], links, media);
  const theirs = buildEditor(theirDoc.getXmlFragment("body"), [], {}, {}).editor;
  mine.commands.setContent({ type: "doc", content });
  return { mine, theirs, menu, myDoc, theirDoc };
}

/** Two collaborative editors seeded from the same state that sync only when `sync()` is called. */
export function disconnectedNoteEditors(content: JSONContent[]) {
  const [aliceDoc, bobDoc] = [new Y.Doc(), new Y.Doc()];
  const alice = buildEditor(aliceDoc.getXmlFragment("body"), [], {}, {}).editor;
  alice.commands.setContent({ type: "doc", content });
  Y.applyUpdate(bobDoc, Y.encodeStateAsUpdate(aliceDoc));
  const bob = buildEditor(bobDoc.getXmlFragment("body"), [], {}, {}).editor;
  const sync = () => {
    Y.applyUpdate(aliceDoc, Y.encodeStateAsUpdate(bobDoc));
    Y.applyUpdate(bobDoc, Y.encodeStateAsUpdate(aliceDoc));
  };
  return { alice, bob, aliceDoc, bobDoc, sync };
}

function buildEditor(
  body: JSONContent | Y.XmlFragment,
  notes: readonly NoteSummary[],
  links: Partial<Pick<NoteLinkOptions, "createPage" | "open">>,
  media: Partial<Pick<MediaOptions, "attachments" | "watchNotes" | "askImageLink">>,
) {
  let menu: OpenMenu | undefined;
  const shown = (next: OpenMenu | undefined) => {
    menu = next;
  };
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [
      ...textBlocks(() => {}),
      NoteLinks.configure({ spaceId, notes: () => notes, ...links }),
      NoteEmbeds.configure({ spaceId, selfNoteId: "self", embedChain: ["self"], notes: () => notes }),
      Media.configure({ note: { accountId: "account", spaceId, noteId: "self" }, ...media }),
      MarkdownPaste.configure({ notes: () => notes }),
      FindInNote,
      CommentAnchors,
      SlashMenu.configure({ render: menuRender("slash", shown) }),
      MentionMenu.configure({ sources: () => ({ notes, self: "self" }), render: menuRender("mention", shown) }),
      ...(body instanceof Y.XmlFragment ? [Collaboration.configure({ fragment: body })] : []),
    ],
    ...(body instanceof Y.XmlFragment ? {} : { content: body }),
  });
  editors.push(editor);
  return { editor, menu: () => menu };
}

// A test DOM has no clipboard events, so pastes carry a stand-in that holds text as a browser's would.
class TestDataTransfer {
  readonly files: File[] = [];
  readonly items = { add: (file: File) => void this.files.push(file) };
  readonly #data = new Map<string, string>();
  get types(): string[] {
    return [...this.#data.keys()];
  }
  getData(type: string): string {
    return this.#data.get(type) ?? "";
  }
  setData(type: string, value: string): void {
    this.#data.set(type, value);
  }
}

class TestClipboardEvent extends Event {
  readonly clipboardData: DataTransfer | null;
  constructor(type: string, init?: ClipboardEventInit) {
    super(type);
    this.clipboardData = init?.clipboardData ?? null;
  }
}

vi.stubGlobal("DataTransfer", TestDataTransfer);

// A test DOM lays nothing out and its ranges cannot be measured, so scrolling the cursor into view, as `focus()` does a
// frame later, measures the empty boxes its elements give.
for (const method of ["getClientRects", "getBoundingClientRect"] as const) {
  Object.defineProperty(Range.prototype, method, {
    configurable: true,
    value: () => document.createElement("div")[method](),
  });
}
vi.stubGlobal("ClipboardEvent", TestClipboardEvent);

/** Pastes `text`, and `html` beside it when given, at `editor`'s selection. */
export function paste(editor: Editor, text: string, html?: string): void {
  const data = new DataTransfer();
  data.setData("text/plain", text);
  if (html !== undefined) data.setData("text/html", html);
  const event = new ClipboardEvent("paste", { clipboardData: data });
  if (html === undefined) editor.view.pasteText(text, event);
  else editor.view.pasteHTML(html, event);
}

/** Pastes `files` and nothing else, as copying files in the system's file manager does. */
export function pasteFiles(editor: Editor, files: readonly File[]): void {
  const data = new DataTransfer();
  for (const file of files) data.items.add(file);
  editor.view.pasteText("", new ClipboardEvent("paste", { clipboardData: data }));
}

/** The position just past the first `words` in `editor`'s body. */
export function after(editor: Editor, words: string): number {
  let found: number | undefined;
  editor.state.doc.descendants((node, pos) => {
    const index = node.isText ? (node.text ?? "").indexOf(words) : -1;
    if (found === undefined && index >= 0) found = pos + index + words.length;
    return found === undefined;
  });
  if (found === undefined) throw new Error(`No "${words}" in the body.`);
  return found;
}

/** Types `text` at `editor`'s cursor a character at a time, so its input rules run as they do for a writer. */
export function typeText(editor: Editor, text: string): void {
  for (const char of text) {
    const { view } = editor;
    const { from, to } = view.state.selection;
    const typed = () => view.state.tr.insertText(char, from, to);
    const handled = view.someProp("handleTextInput", (handle) => handle(view, from, to, char, typed));
    if (handled !== true) view.dispatch(typed());
  }
}

// Links from a Note to other Notes in its Space: a page Block on a line of its own, or a mention inside a sentence.
// A link stores only the linked Note's ID and draws that Note's current title and icon, so renames show everywhere.
import { noteLinkTypes } from "@jukpo/core/note-doc";
import { Extension, mergeAttributes, Node, type NodeViewRendererProps } from "@tiptap/core";
import { mount, unmount } from "svelte";
import type { NoteSummary } from "../../bridge";
import { openModeForEvent, type OpenMode } from "../tabs";
import { noteDisplayTitle } from "../tree";
import Icon from "../workspace/Icon.svelte";

export type NoteLinkOptions = {
  /** The Space's Notes as they are now. */
  notes: () => readonly NoteSummary[];
  /** Calls `redraw` whenever the Space's Notes may have changed; returns a way to stop. */
  watchNotes: (redraw: () => void) => () => void;
  open: (noteId: string, mode: OpenMode) => void;
  /** Creates an empty Note beside this one and resolves its ID; undefined when creating it failed and was reported. */
  createPage: () => Promise<string | undefined>;
  /** Hears why a page could not be created, since the command that asked has already returned. */
  onerror: (error: unknown) => void;
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    noteLinks: {
      /** Creates a new Note beside this one, links to it here as a page Block, and opens it. */
      addPage: () => ReturnType;
    };
  }
}

/** How a link names a Note; undefined means the Note was deleted. */
export function linkTitle(note: NoteSummary | undefined): string {
  return note === undefined ? "Deleted note" : noteDisplayTitle(note.title);
}

const noteAttribute = {
  note: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute("data-note"),
    renderHTML: (attributes: Record<string, unknown>) => ({ "data-note": attributes.note }),
  },
};

function linkedNote(options: NoteLinkOptions, id: unknown): NoteSummary | undefined {
  return typeof id === "string" ? options.notes().find((note) => note.id === id) : undefined;
}

// The clickable title both kinds of link draw, inside a `tag` of their own.
function linkView(options: NoteLinkOptions, tag: "div" | "span", type: string) {
  return ({ node }: NodeViewRendererProps) => {
    const dom = document.createElement(tag);
    dom.dataset.type = type;
    const link = document.createElement("button");
    link.type = "button";
    link.className = "note-link";
    link.contentEditable = "false";
    const label = document.createElement("span");
    link.append(label);
    dom.append(link);

    const drawIcon = (icon: string | null) =>
      mount(Icon, { target: link, anchor: label, props: { name: "note", icon } });
    let shownIcon: string | null = null;
    let icon = drawIcon(shownIcon);
    let id: unknown = node.attrs.note;
    const draw = () => {
      const linked = linkedNote(options, id);
      label.textContent = linkTitle(linked);
      link.disabled = linked === undefined;
      const chosen = linked?.icon ?? null;
      if (chosen === shownIcon) return;
      void unmount(icon);
      shownIcon = chosen;
      icon = drawIcon(chosen);
    };
    draw();
    const stop = options.watchNotes(draw);

    const follow = (event: MouseEvent) => {
      if (typeof id === "string") options.open(id, openModeForEvent(event));
    };
    link.addEventListener("mousedown", (event) => event.preventDefault());
    link.addEventListener("click", follow);
    link.addEventListener("auxclick", (event) => {
      if (event.button === 1) follow(event);
    });

    return {
      dom,
      stopEvent: (event: Event) => event.target instanceof globalThis.Node && link.contains(event.target),
      ignoreMutation: () => true,
      update: (updated: typeof node) => {
        if (updated.type !== node.type) return false;
        id = updated.attrs.note;
        draw();
        return true;
      },
      destroy: () => {
        stop();
        void unmount(icon);
      },
    };
  };
}

function pageLink(options: NoteLinkOptions) {
  return Node.create({
    name: noteLinkTypes.block,
    group: "block",
    atom: true,
    selectable: true,
    draggable: true,
    addAttributes: () => noteAttribute,
    parseHTML: () => [{ tag: 'div[data-type="note-link"]' }],
    renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-type": "note-link" })],
    renderText: ({ node }) => linkTitle(linkedNote(options, node.attrs.note)),
    addNodeView: () => linkView(options, "div", "note-link"),

    addCommands() {
      return {
        addPage: () => () => {
          options.createPage().then((id) => {
            if (id === undefined || this.editor.isDestroyed || !this.editor.isEditable) return;
            this.editor
              .chain()
              .focus()
              .insertContent({ type: this.name, attrs: { note: id } })
              .run();
            options.open(id, "current");
          }, options.onerror);
          return true;
        },
      };
    },
  });
}

function mention(options: NoteLinkOptions) {
  return Node.create({
    name: noteLinkTypes.mention,
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,
    addAttributes: () => noteAttribute,
    parseHTML: () => [{ tag: 'span[data-type="note-mention"]' }],
    renderHTML: ({ HTMLAttributes }) => ["span", mergeAttributes(HTMLAttributes, { "data-type": "note-mention" })],
    renderText: ({ node }) => linkTitle(linkedNote(options, node.attrs.note)),
    addNodeView: () => linkView(options, "span", "note-mention"),
  });
}

/** Both kinds of link to a Note: the `noteLink` Block and the inline `noteMention` that the "@" menu inserts. */
export const NoteLinks = Extension.create<NoteLinkOptions>({
  name: "noteLinks",

  addOptions() {
    return {
      notes: () => [],
      watchNotes: () => () => {},
      open: () => {},
      createPage: () => Promise.reject(new Error("No way to create a Note")),
      onerror: () => {},
    };
  },

  addExtensions() {
    return [pageLink(this.options), mention(this.options)];
  },
});

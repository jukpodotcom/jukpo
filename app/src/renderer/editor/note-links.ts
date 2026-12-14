// Inline links from a Note to other Notes in its Space (`[[...]]`). Each link stores only the target Note's ID and
// draws that Note's current title and icon, so renames show everywhere. A copied link carries its Space and title, so
// it pastes as a link only into its own Space, and as the title's words anywhere else.
import { noteLinkTypes } from "@jukpo/core/note-doc";
import { isUuid } from "@jukpo/core/protocol";
import { Extension, mergeAttributes, Node, type NodeViewRendererProps } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { mount, unmount } from "svelte";
import type { NoteSummary } from "../../bridge";
import { openModeForEvent, type OpenMode } from "../tabs";
import { noteDisplayTitle } from "../tree";
import Icon from "../workspace/Icon.svelte";

export type NoteLinkOptions = {
  /** The Space whose Notes this editor links, the only one a pasted link may point into. */
  spaceId: string;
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
      /** Creates a new Note beside this one, links to it inline, and opens it. */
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

function linkView(options: NoteLinkOptions) {
  return ({ node }: NodeViewRendererProps) => {
    const dom = document.createElement("span");
    dom.dataset.type = "note-mention";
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

function mention(options: NoteLinkOptions) {
  return Node.create({
    name: noteLinkTypes.mention,
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,
    addAttributes: () => noteAttribute,
    parseHTML: () => [
      {
        tag: 'span[data-type="note-mention"]',
        getAttrs: (element: HTMLElement) =>
          isUuid(element.getAttribute("data-note")) && element.getAttribute("data-space") === options.spaceId
            ? null
            : false,
      },
    ],
    renderHTML: ({ node, HTMLAttributes }) => [
      "span",
      mergeAttributes(HTMLAttributes, { "data-type": "note-mention", "data-space": options.spaceId }),
      linkTitle(linkedNote(options, node.attrs.note)),
    ],
    renderText: ({ node }) => linkTitle(linkedNote(options, node.attrs.note)),
    addNodeView: () => linkView(options),

    addCommands() {
      return {
        addPage:
          () =>
          ({ tr, dispatch }) => {
            if (dispatch === undefined) return true;
            const { editor } = this;
            // The link goes where "/page" was picked, followed through every edit made while the Note is created.
            let at = tr.selection.from;
            const follow = (event: { transaction: Transaction; appendedTransactions: Transaction[] }) => {
              for (const each of [event.transaction, ...event.appendedTransactions]) {
                if (each !== tr) at = each.mapping.map(at);
              }
            };
            editor.on("transaction", follow);
            options
              .createPage()
              .finally(() => editor.off("transaction", follow))
              .then((id) => {
                if (id === undefined || editor.isDestroyed || !editor.isEditable) return;
                // The writer's cursor stays where they left it, which may be elsewhere by now.
                editor.commands.insertContentAt(
                  at,
                  { type: this.name, attrs: { note: id } },
                  { updateSelection: false },
                );
                options.open(id, "current");
              }, options.onerror);
            return true;
          },
      };
    },
  });
}

/** Inline Note link (`noteMention`) inserted by the "[[" menu and "/page". */
export const NoteLinks = Extension.create<NoteLinkOptions>({
  name: "noteLinks",

  addOptions() {
    return {
      spaceId: "",
      notes: () => [],
      watchNotes: () => () => {},
      open: () => {},
      createPage: () => Promise.reject(new Error("No way to create a Note")),
      onerror: () => {},
    };
  },

  addExtensions() {
    return [mention(this.options)];
  },
});

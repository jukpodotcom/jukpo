// Inline wikilinks to Pages and heading/block anchors (`[[Page]]`, `[[Page|alias]]`, `[[Page#Heading]]`,
// `[[#Heading]]`, `^block-id`, `[[Page#^block-id]]`). Links store the target Page UUID plus optional `{ alias, heading,
// blockId }` so renames and moves never break links. A copied link carries its Space so it pastes only into its Space.
import { noteLinkTypes } from "@jukpo/core/note-doc";
import { isUuid } from "@jukpo/core/protocol";
import {
  extractTrailingBlockId,
  isValidBlockId,
  normalizeHeadingText,
  noteLinkDisplayText,
  parseWikilink,
  trailingBlockIdPattern,
  wikilinkAnchorOf,
  wikilinkAttrsOf,
  type NoteAnchor,
} from "@jukpo/core/wikilinks";
import { Extension, InputRule, mergeAttributes, Node, type Editor, type NodeViewRendererProps } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { mount, unmount } from "svelte";
import type { NoteSummary } from "../../bridge";
import { openModeForEvent, type OpenMode } from "../tabs";
import { noteDisplayTitle, resolveNoteByTitle } from "../tree";
import Icon from "../workspace/Icon.svelte";
import { pinPosition } from "./pins";

export type NoteLinkOptions = {
  /** The Space whose Notes this editor links, the only one a pasted link may point into. */
  spaceId: string;
  /** The Space's Notes as they are now. */
  notes: () => readonly NoteSummary[];
  /** Calls `redraw` whenever the Space's Notes may have changed; returns a way to stop. */
  watchNotes: (redraw: () => void) => () => void;
  open: (noteId: string, mode: OpenMode, anchor?: NoteAnchor) => void;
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
  return note === undefined ? "Deleted page" : noteDisplayTitle(note.title);
}

const anchorFlashKey = new PluginKey<DecorationSet>("anchorFlash");
const blockIdPluginKey = new PluginKey<DecorationSet>("blockIdDecorations");
const flashTimers = new WeakMap<Editor, ReturnType<typeof setTimeout>>();

/**
 * Scrolls the editor to the heading or `^block-id` named by `anchor` and briefly highlights the target Block.
 * Returns true if a matching heading or Block was found.
 */
export function scrollToNoteAnchor(editor: Editor, anchor: NoteAnchor): boolean {
  if (editor.isDestroyed) return false;
  const found = findAnchorPosition(editor.state.doc, anchor);
  if (found === undefined) return false;

  const dom = editor.view.nodeDOM(found.pos);
  let element: Element | null;
  if (dom instanceof HTMLElement) {
    element = dom;
  } else {
    const resolved = editor.view.domAtPos(Math.min(found.pos + 1, editor.state.doc.content.size)).node;
    element = resolved instanceof HTMLElement ? resolved : resolved.parentElement;
  }
  if (element !== null && typeof element.scrollIntoView === "function") {
    element.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const prev = flashTimers.get(editor);
  if (prev !== undefined) clearTimeout(prev);
  editor.view.dispatch(
    editor.state.tr
      .setMeta(anchorFlashKey, { from: found.pos, to: found.pos + found.size })
      .setMeta("addToHistory", false),
  );
  flashTimers.set(
    editor,
    setTimeout(() => {
      flashTimers.delete(editor);
      if (!editor.isDestroyed) {
        editor.view.dispatch(editor.state.tr.setMeta(anchorFlashKey, null).setMeta("addToHistory", false));
      }
    }, 1600),
  );
  return true;
}

function findAnchorPosition(doc: ProseMirrorNode, anchor: NoteAnchor): { pos: number; size: number } | undefined {
  if (anchor.blockId !== undefined && isValidBlockId(anchor.blockId)) {
    const exactTarget = anchor.blockId;
    const lowerTarget = anchor.blockId.toLowerCase();
    let caseMatch: { pos: number; size: number } | undefined;
    let exactMatch: { pos: number; size: number } | undefined;
    doc.descendants((node, pos) => {
      if (exactMatch !== undefined) return false;
      if (node.type.name === "hiddenCommentBlock" || node.type.name === "codeBlock") return false;
      if (!node.isTextblock) return true;
      const extracted = extractTrailingBlockId(visibleText(node));
      if (extracted === undefined) return false;
      if (extracted.blockId === exactTarget) {
        exactMatch = { pos, size: node.nodeSize };
        return false;
      }
      if (caseMatch === undefined && extracted.blockId.toLowerCase() === lowerTarget) {
        caseMatch = { pos, size: node.nodeSize };
      }
      return false;
    });
    return exactMatch ?? caseMatch;
  }
  if (anchor.heading !== undefined) {
    const wanted = normalizeHeadingText(anchor.heading);
    if (wanted === "") return undefined;
    let found: { pos: number; size: number } | undefined;
    doc.descendants((node, pos) => {
      if (found !== undefined) return false;
      if (node.type.name === "hiddenCommentBlock") return false;
      if (node.type.name !== "heading") return true;
      if (normalizeHeadingText(visibleText(node)) === wanted) {
        found = { pos, size: node.nodeSize };
        return false;
      }
      return false;
    });
    return found;
  }
  return undefined;
}

function visibleText(node: ProseMirrorNode): string {
  let out = "";
  node.forEach((child) => {
    if (child.marks.some((mark) => mark.type.name === "hiddenComment" || mark.type.name === "code")) return;
    if (child.type.name === "hardBreak") out += "\n";
    else if (child.isText) out += child.text ?? "";
    else if (child.type.name === "mathInline") out += typeof child.attrs.latex === "string" ? child.attrs.latex : "";
    else if (child.type.name === noteLinkTypes.mention) {
      const attrs = wikilinkAttrsOf(child.attrs);
      out += attrs.alias ?? attrs.heading ?? (attrs.blockId !== null ? `^${attrs.blockId}` : "");
    }
  });
  return out;
}

function buildBlockIdDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "hiddenCommentBlock" || node.type.name === "codeBlock") return false;
    if (!node.isTextblock || node.childCount === 0) return true;
    // Validate against the whole visible text first so `word` + bold `^id` or inline code `` `^id` `` is rejected.
    const extracted = extractTrailingBlockId(visibleText(node));
    if (extracted === undefined) return false;
    let targetOffset = -1;
    let targetChild: ProseMirrorNode | undefined;
    node.forEach((child, offset) => {
      if (child.marks.some((mark) => mark.type.name === "hiddenComment")) return;
      targetOffset = offset;
      targetChild = child;
    });
    if (targetChild === undefined || !targetChild.isText) return false;
    if (targetChild.marks.some((mark) => mark.type.name === "code")) return false;
    const text = targetChild.text ?? "";
    const match = trailingBlockIdPattern.exec(text);
    const token = match?.[1];
    if (match === null || token === undefined) return false;
    const tokenOffsetInChild = text.lastIndexOf(token);
    const childStart = pos + 1 + targetOffset;
    decorations.push(
      Decoration.inline(childStart + tokenOffsetInChild, childStart + tokenOffsetInChild + token.length, {
        class: "block-id-tag",
      }),
    );
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

const noteAttributes = {
  note: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute("data-note"),
    renderHTML: (attributes: Record<string, unknown>) =>
      typeof attributes.note === "string" && attributes.note !== "" ? { "data-note": attributes.note } : {},
  },
  alias: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute("data-alias"),
    renderHTML: (attributes: Record<string, unknown>) =>
      typeof attributes.alias === "string" && attributes.alias !== "" ? { "data-alias": attributes.alias } : {},
  },
  heading: {
    default: null,
    parseHTML: (element: HTMLElement) =>
      isValidBlockId(element.getAttribute("data-block-id")) ? null : element.getAttribute("data-heading"),
    renderHTML: (attributes: Record<string, unknown>) =>
      typeof attributes.heading === "string" && attributes.heading !== "" ? { "data-heading": attributes.heading } : {},
  },
  blockId: {
    default: null,
    parseHTML: (element: HTMLElement) => {
      const raw = element.getAttribute("data-block-id");
      return isValidBlockId(raw) ? raw : null;
    },
    renderHTML: (attributes: Record<string, unknown>) =>
      typeof attributes.blockId === "string" && attributes.blockId !== ""
        ? { "data-block-id": attributes.blockId }
        : {},
  },
};

function linkedNote(options: NoteLinkOptions, id: unknown): NoteSummary | undefined {
  return typeof id === "string" ? options.notes().find((note) => note.id === id) : undefined;
}

function insideLiteralMark(state: Editor["state"], from: number, to: number): boolean {
  const $from = state.doc.resolve(from);
  if ($from.parent.type.spec.code === true) return true;
  for (let depth = $from.depth; depth >= 0; depth--) {
    if ($from.node(depth).type.name === "hiddenCommentBlock") return true;
  }
  for (const name of ["hiddenComment", "code", "link"]) {
    const type = state.schema.marks[name];
    if (type === undefined) continue;
    if ($from.marks().some((mark) => mark.type === type) || state.doc.rangeHasMark(from, to, type)) return true;
  }
  const prefix = $from.parent.textBetween(0, $from.parentOffset, "\0", "\0");
  return (prefix.match(/%%/g) ?? []).length % 2 === 1;
}

function linkView(options: NoteLinkOptions) {
  return ({ node, editor }: NodeViewRendererProps) => {
    const dom = document.createElement("span");
    dom.dataset.type = "note-mention";
    const link = document.createElement("button");
    link.type = "button";
    link.className = "note-link";
    link.contentEditable = "false";
    const label = document.createElement("span");
    link.append(label);
    dom.append(link);

    const drawIcon = (name: "note" | "link", icon: string | null) =>
      mount(Icon, { target: link, anchor: label, props: { name, icon } });
    let shownName: "note" | "link" = "note";
    let shownIcon: string | null = null;
    let icon = drawIcon(shownName, shownIcon);
    let current = node;

    const draw = () => {
      const attrs = wikilinkAttrsOf(current.attrs);
      const linked = attrs.note === null ? undefined : linkedNote(options, attrs.note);
      const title = linked === undefined ? undefined : noteDisplayTitle(linked.title);
      label.textContent = noteLinkDisplayText(attrs, title);
      link.disabled = attrs.note !== null && linked === undefined;
      const nextName: "note" | "link" = attrs.note === null ? "link" : "note";
      const nextIcon = attrs.note === null ? "hash" : (linked?.icon ?? null);
      if (nextName === shownName && nextIcon === shownIcon) return;
      void unmount(icon);
      shownName = nextName;
      shownIcon = nextIcon;
      icon = drawIcon(nextName, nextIcon);
    };
    draw();
    const stop = options.watchNotes(draw);

    const follow = (event: MouseEvent) => {
      if (link.disabled) return;
      const attrs = wikilinkAttrsOf(current.attrs);
      const anchor = wikilinkAnchorOf(attrs);
      if (attrs.note === null) {
        if (anchor !== undefined) scrollToNoteAnchor(editor, anchor);
        return;
      }
      options.open(attrs.note, openModeForEvent(event), anchor);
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
        current = updated;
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
    addAttributes: () => noteAttributes,
    parseHTML: () => [
      {
        tag: 'span[data-type="note-mention"]',
        getAttrs: (element: HTMLElement) => {
          if (element.getAttribute("data-space") !== options.spaceId) return false;
          const rawNote = element.getAttribute("data-note");
          const rawHeading = element.getAttribute("data-heading");
          const rawBlockId = element.getAttribute("data-block-id");
          if (rawBlockId !== null && !isValidBlockId(rawBlockId)) return false;
          if (rawNote !== null) return isUuid(rawNote) ? null : false;
          if (rawBlockId !== null) return null;
          return rawHeading !== null && rawHeading.trim() !== "" ? null : false;
        },
      },
    ],
    renderHTML: ({ node, HTMLAttributes }) => {
      const attrs = wikilinkAttrsOf(node.attrs);
      const linked = attrs.note === null ? undefined : linkedNote(options, attrs.note);
      const title = linked === undefined ? undefined : noteDisplayTitle(linked.title);
      return [
        "span",
        mergeAttributes(HTMLAttributes, { "data-type": "note-mention", "data-space": options.spaceId }),
        noteLinkDisplayText(attrs, title),
      ];
    },
    renderText: ({ node }) => {
      const attrs = wikilinkAttrsOf(node.attrs);
      const linked = attrs.note === null ? undefined : linkedNote(options, attrs.note);
      const title = linked === undefined ? undefined : noteDisplayTitle(linked.title);
      return noteLinkDisplayText(attrs, title);
    },
    addNodeView: () => linkView(options),

    addInputRules() {
      return [
        new InputRule({
          // Converts typed `[[Page]]`, `[[Page|alias]]`, `[[Page#Heading]]`, `[[#Heading]]`, and `[[Page#^block-id]]`
          // into a UUID-backed `noteMention` when closed with `]]`. Leaves `![[...]]` embeds untouched.
          find: /(?<!!)\[\[([^\r\n[\]]+)\]\]$/,
          handler: ({ state, range, match }) => {
            if (insideLiteralMark(state, range.from, range.to)) return null;
            const parsed = parseWikilink(match[1] ?? "");
            if (parsed === undefined) return null;
            if (parsed.target === null) {
              state.tr.replaceWith(
                range.from,
                range.to,
                this.type.create({
                  note: null,
                  alias: parsed.alias,
                  heading: parsed.heading,
                  blockId: parsed.blockId,
                }),
              );
              return;
            }
            const found = resolveNoteByTitle(options.notes(), parsed.target);
            if (found === undefined) return null;
            state.tr.replaceWith(
              range.from,
              range.to,
              this.type.create({
                note: found.id,
                alias: parsed.alias,
                heading: parsed.heading,
                blockId: parsed.blockId,
              }),
            );
          },
        }),
      ];
    },

    addCommands() {
      return {
        addPage:
          () =>
          ({ tr, dispatch }) => {
            if (dispatch === undefined) return true;
            const { editor } = this;
            // The link goes where "/page" was picked, found again after every edit made while the Note is created; a
            // line deleted meanwhile gets no link. `tr` has not applied yet, so the spot is pinned as it was before.
            const pin = pinPosition(editor, tr.mapping.invert().map(tr.selection.from, -1));
            options
              .createPage()
              .then((id) => {
                if (id === undefined || editor.isDestroyed || !editor.isEditable) return;
                const at = pin.at();
                // The writer's cursor stays where they left it, which may be elsewhere by now.
                if (at !== undefined) {
                  editor.commands.insertContentAt(
                    at,
                    { type: this.name, attrs: { note: id } },
                    { updateSelection: false },
                  );
                }
                options.open(id, "current");
              }, options.onerror)
              .finally(() => pin.release());
            return true;
          },
      };
    },
  });
}

/** Inline Note link (`noteMention`), `[[...]]` input rule, `^block-id` decorations, and anchor flash plugin. */
export const NoteLinks = Extension.create<NoteLinkOptions>({
  name: "noteLinks",

  addOptions() {
    return {
      spaceId: "",
      notes: () => [],
      watchNotes: () => () => {},
      open: () => {},
      createPage: () => Promise.reject(new Error("No way to create a page")),
      onerror: () => {},
    };
  },

  addExtensions() {
    return [mention(this.options)];
  },

  addProseMirrorPlugins() {
    const { editor } = this;
    return [
      new Plugin({
        key: blockIdPluginKey,
        state: {
          init: (_, state) => buildBlockIdDecorations(state.doc),
          apply: (tr, prev) => (tr.docChanged ? buildBlockIdDecorations(tr.doc) : prev),
        },
        props: {
          decorations: (state) => blockIdPluginKey.getState(state),
        },
      }),
      new Plugin<DecorationSet>({
        key: anchorFlashKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, prev) => {
            const next: { from: number; to: number } | null | undefined = tr.getMeta(anchorFlashKey);
            if (next === null) return DecorationSet.empty;
            if (next !== undefined) {
              return DecorationSet.create(tr.doc, [Decoration.node(next.from, next.to, { class: "anchor-flash" })]);
            }
            return tr.docChanged ? prev.map(tr.mapping, tr.doc) : prev;
          },
        },
        props: {
          decorations: (state) => anchorFlashKey.getState(state),
        },
        view: () => ({
          destroy: () => {
            const timer = flashTimers.get(editor);
            if (timer !== undefined) {
              clearTimeout(timer);
              flashTimers.delete(editor);
            }
          },
        }),
      }),
    ];
  },
});

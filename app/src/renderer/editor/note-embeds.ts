// Live transclusion embeds (`![[Page]]`, `![[Page#Heading]]`, `![[Page#^block-id]]`, `![[#Heading]]`,
// `![[#^block-id]]`). Embeds store target Page UUID + optional heading/blockId, render a live read-only preview synced
// to the target NoteDoc, and guard against circular or deeply nested embeds.
import { noteLinkTypes, type BlockJson, type NoteDoc } from "@jukpo/core/note-doc";
import { isUuid } from "@jukpo/core/protocol";
import {
  extractBlockById,
  extractSectionBlocks,
  formatEmbedMarkdown,
  isValidBlockId,
  normalizeHeadingText,
  noteLinkDisplayText,
  parseWikilink,
  wikilinkAnchorOf,
  wikilinkAttrsOf,
  type NoteAnchor,
} from "@jukpo/core/wikilinks";
import {
  Editor,
  InputRule,
  mergeAttributes,
  Node,
  type Extensions,
  type JSONContent,
  type NodeViewRendererProps,
} from "@tiptap/core";
import { mount, unmount } from "svelte";
import type { NoteSummary } from "../../bridge";
import { openModeForEvent, type OpenMode } from "../tabs";
import { noteDisplayTitle, resolveNoteByTitle } from "../tree";
import Icon from "../workspace/Icon.svelte";
import { basePreview, type BasePreview, type BasePreviewOptions } from "./base-preview";

/** Acquired NoteDoc handle used by a live embed to read and subscribe to target changes. */
export type AcquiredEmbedNote = {
  readonly doc: Pick<NoteDoc, "blocks" | "onUpdate"> & Partial<Pick<NoteDoc, "kind" | "baseYaml" | "setBaseYaml">>;
  release(): void;
};

export type NoteEmbedOptions = {
  /** The Space whose Pages this editor embeds, the only one a pasted embed may point into. */
  spaceId: string;
  /** The hosting Page's UUID, used to resolve same-page embeds and detect direct self-embeds. */
  selfNoteId: string;
  /** Ancestor target keys already being embedded above this editor, preventing circular recursion. */
  embedChain: readonly string[];
  /** The Space's Pages as they are now. */
  notes: () => readonly NoteSummary[];
  /** Calls `redraw` whenever the Space's Pages change (rename, delete, icon). */
  watchNotes: (redraw: () => void) => () => void;
  /** Acquires the target NoteDoc for live reading; resolves undefined if the Page cannot be opened. */
  acquireNote: (noteId: string) => Promise<AcquiredEmbedNote | undefined>;
  /** Builds read-only Tiptap extensions for the nested preview editor, given the target Page ID and ancestor chain. */
  previewExtensions: (targetId: string, nextChain: readonly string[]) => Extensions;
  /** Opens the embedded Page (optionally scrolling to its heading or block-ID anchor). */
  open: (noteId: string, mode: OpenMode, anchor?: NoteAnchor) => void;
  /** Live Base preview options used when transcluding a standalone Base (`![[MyBase]]` or `![[MyBase#View]]`). */
  base?: BasePreviewOptions;
};

const MAX_EMBED_DEPTH = 4;

const embedAttributes = {
  note: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute("data-note"),
    renderHTML: (attributes: Record<string, unknown>) =>
      typeof attributes.note === "string" && attributes.note !== "" ? { "data-note": attributes.note } : {},
  },
  heading: {
    default: null,
    parseHTML: (element: HTMLElement) => {
      if (isValidBlockId(element.getAttribute("data-block-id"))) return null;
      const raw = element.getAttribute("data-heading")?.trim() ?? "";
      return raw === "" ? null : raw;
    },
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

function toJsonNode(block: BlockJson): JSONContent {
  const node: JSONContent = { type: block.type };
  if (block.attrs !== undefined) node.attrs = { ...block.attrs };
  if (block.text !== undefined) node.text = block.text;
  if (block.marks !== undefined) {
    node.marks = block.marks.map((mark) =>
      mark.attrs === undefined ? { type: mark.type } : { type: mark.type, attrs: { ...mark.attrs } },
    );
  }
  if (block.content !== undefined) node.content = block.content.map(toJsonNode);
  return node;
}

function isEffectivelyEmpty(blocks: readonly BlockJson[]): boolean {
  if (blocks.length === 0) return true;
  if (blocks.length === 1) {
    const first = blocks[0];
    if (first?.type === "paragraph" && (first.content === undefined || first.content.length === 0)) return true;
  }
  return false;
}

function embedTargetKey(noteId: string, heading: string | null, blockId: string | null): string {
  if (blockId !== null) return `${noteId}#^${blockId.toLowerCase()}`;
  if (heading !== null) return `${noteId}#${normalizeHeadingText(heading)}`;
  return noteId;
}

function embedView(options: NoteEmbedOptions) {
  return ({ node }: NodeViewRendererProps) => {
    const dom = document.createElement("section");
    dom.className = "note-embed";
    dom.dataset.type = "note-embed";
    dom.contentEditable = "false";

    const header = document.createElement("div");
    header.className = "note-embed-header";

    const titleButton = document.createElement("button");
    titleButton.type = "button";
    titleButton.className = "note-embed-title";
    const label = document.createElement("span");
    titleButton.append(label);
    header.append(titleButton);

    const body = document.createElement("div");
    body.className = "note-embed-body";

    const status = document.createElement("p");
    status.className = "note-embed-status";

    const previewHost = document.createElement("div");
    previewHost.className = "note-embed-content";
    previewHost.hidden = true;

    body.append(status, previewHost);
    dom.append(header, body);

    const drawIcon = (name: "note" | "link" | "table", icon: string | null) =>
      mount(Icon, { target: titleButton, anchor: label, props: { name, icon } });
    let shownName: "note" | "link" | "table" = "note";
    let shownIcon: string | null = null;
    let icon = drawIcon(shownName, shownIcon);

    let current = node;
    let destroyed = false;
    let loadSeq = 0;
    let loadedTargetKey: string | undefined;
    let handle: AcquiredEmbedNote | undefined;
    let stopDocWatch: (() => void) | undefined;
    let previewEditor: Editor | undefined;
    let previewBase: BasePreview | undefined;

    const releaseDoc = (): void => {
      stopDocWatch?.();
      stopDocWatch = undefined;
      handle?.release();
      handle = undefined;
      loadedTargetKey = undefined;
    };

    const destroyPreview = (): void => {
      previewEditor?.destroy();
      previewEditor = undefined;
      previewBase?.destroy();
      previewBase = undefined;
      previewHost.replaceChildren();
      previewHost.hidden = true;
    };

    const renderBaseDoc = (doc: AcquiredEmbedNote["doc"]): void => {
      if (options.base === undefined) {
        showStatus("Base preview unavailable.", "empty");
        return;
      }
      const attrs = wikilinkAttrsOf(current.attrs);
      status.hidden = true;
      previewHost.hidden = false;
      dom.dataset.state = "drawn";
      if (previewBase === undefined) {
        previewEditor?.destroy();
        previewEditor = undefined;
        previewBase = basePreview({
          ...options.base,
          rowLimit: 4,
          showSourceToggle: false,
          ...(attrs.heading !== null ? { initialViewName: attrs.heading } : {}),
          ...(doc.setBaseYaml !== undefined
            ? {
                onSaveYaml: (nextYaml) => {
                  doc.setBaseYaml?.(nextYaml);
                },
              }
            : {}),
        });
        previewHost.replaceChildren(previewBase.element);
      }
      previewBase.show(doc.baseYaml ?? "");
    };

    const showStatus = (message: string, kind: "empty" | "error" | "loading"): void => {
      destroyPreview();
      status.textContent = message;
      status.hidden = false;
      dom.dataset.state = kind;
    };

    const renderBlocks = (blocks: readonly BlockJson[], targetId: string, nextChain: readonly string[]): void => {
      const attrs = wikilinkAttrsOf(current.attrs);
      let slice: readonly BlockJson[] | undefined;
      if (attrs.blockId !== null) {
        const matched = extractBlockById(blocks, attrs.blockId);
        slice = matched === undefined ? undefined : [matched];
      } else if (attrs.heading !== null) {
        slice = extractSectionBlocks(blocks, attrs.heading);
      } else {
        slice = blocks;
      }

      if (slice === undefined) {
        showStatus(attrs.blockId !== null ? `Block ^${attrs.blockId} not found.` : "Heading not found.", "empty");
        return;
      }
      if (isEffectivelyEmpty(slice)) {
        showStatus("This page is empty.", "empty");
        return;
      }

      const content: JSONContent = { type: "doc", content: slice.map(toJsonNode) };
      try {
        status.hidden = true;
        previewHost.hidden = false;
        dom.dataset.state = "drawn";
        if (previewEditor === undefined) {
          previewEditor = new Editor({
            element: previewHost,
            editable: false,
            injectCSS: false,
            extensions: options.previewExtensions(targetId, nextChain),
            content,
          });
        } else if (!previewEditor.isDestroyed) {
          previewEditor.commands.setContent(content, { emitUpdate: false });
        }
      } catch {
        showStatus("Could not render embedded page.", "error");
      }
    };

    const syncHeaderAndContent = (forceRender: boolean): void => {
      if (destroyed) return;
      const attrs = wikilinkAttrsOf(current.attrs);
      const targetId = attrs.note ?? options.selfNoteId;
      const linked = attrs.note === null ? undefined : options.notes().find((entry) => entry.id === attrs.note);
      const title = linked === undefined ? undefined : noteDisplayTitle(linked.title);
      label.textContent = noteLinkDisplayText({ ...attrs, alias: null }, title);
      titleButton.disabled = attrs.note !== null && linked === undefined;
      dom.setAttribute("aria-label", `Embedded page: ${label.textContent}`);

      const nextName: "note" | "link" | "table" =
        attrs.note === null ? "link" : linked?.kind === "base" ? "table" : "note";
      const nextIcon = attrs.note === null ? "hash" : (linked?.icon ?? null);
      if (nextName !== shownName || nextIcon !== shownIcon) {
        void unmount(icon);
        shownName = nextName;
        shownIcon = nextIcon;
        icon = drawIcon(nextName, nextIcon);
      }

      if (attrs.note !== null && linked === undefined) {
        loadSeq += 1;
        releaseDoc();
        showStatus("Deleted page.", "error");
        return;
      }

      const targetKey = embedTargetKey(targetId, attrs.heading, attrs.blockId);
      const isWholeSelfEmbed = attrs.note === options.selfNoteId && attrs.heading === null && attrs.blockId === null;
      const isWholePageCycle =
        attrs.heading === null &&
        attrs.blockId === null &&
        options.embedChain.some((entry) => entry === targetId || entry.startsWith(`${targetId}#`));
      const isCycle = isWholeSelfEmbed || options.embedChain.includes(targetKey) || isWholePageCycle;
      if (isCycle) {
        loadSeq += 1;
        releaseDoc();
        showStatus("Circular embed.", "error");
        return;
      }
      if (options.embedChain.length >= MAX_EMBED_DEPTH) {
        loadSeq += 1;
        releaseDoc();
        showStatus("Embed depth limit reached.", "error");
        return;
      }

      const nextChain = [...options.embedChain, targetKey];
      if (loadedTargetKey === targetKey && handle !== undefined) {
        if (forceRender) {
          if (handle.doc.kind === "base") renderBaseDoc(handle.doc);
          else renderBlocks(handle.doc.blocks, targetId, nextChain);
        }
        return;
      }

      const asked = ++loadSeq;
      releaseDoc();
      showStatus("Loading embed…", "loading");
      void options
        .acquireNote(targetId)
        .then((acquired) => {
          if (destroyed || asked !== loadSeq) {
            acquired?.release();
            return;
          }
          if (acquired === undefined) {
            showStatus("Page unavailable.", "error");
            return;
          }
          handle = acquired;
          loadedTargetKey = targetKey;
          const renderCurrent = (): void => {
            if (acquired.doc.kind === "base") renderBaseDoc(acquired.doc);
            else renderBlocks(acquired.doc.blocks, targetId, nextChain);
          };
          stopDocWatch = acquired.doc.onUpdate(() => {
            if (!destroyed && asked === loadSeq && handle === acquired) renderCurrent();
          });
          renderCurrent();
        })
        .catch(() => {
          if (!destroyed && asked === loadSeq) {
            releaseDoc();
            showStatus("Could not load embedded page.", "error");
          }
        });
    };

    syncHeaderAndContent(true);
    const stopNotesWatch = options.watchNotes(() => syncHeaderAndContent(false));

    const openTarget = (event: MouseEvent): void => {
      if (titleButton.disabled) return;
      event.preventDefault();
      const attrs = wikilinkAttrsOf(current.attrs);
      const targetId = attrs.note ?? options.selfNoteId;
      options.open(targetId, openModeForEvent(event), wikilinkAnchorOf(attrs));
    };
    titleButton.addEventListener("mousedown", (event) => event.preventDefault());
    titleButton.addEventListener("click", openTarget);
    titleButton.addEventListener("auxclick", (event) => {
      if (event.button === 1) openTarget(event);
    });

    return {
      dom,
      stopEvent: (event: Event) => {
        if (event.type === "dragstart") return false;
        const target = event.target;
        return target instanceof globalThis.Node && (titleButton.contains(target) || previewHost.contains(target));
      },
      ignoreMutation: () => true,
      update: (updated: typeof node) => {
        if (updated.type !== node.type) return false;
        current = updated;
        syncHeaderAndContent(true);
        return true;
      },
      destroy: () => {
        destroyed = true;
        loadSeq += 1;
        stopNotesWatch();
        releaseDoc();
        destroyPreview();
        void unmount(icon);
      },
    };
  };
}

/** Tiptap block node for Obsidian transclusion embeds (`![[Page]]`, `![[Page#Heading]]`, `![[Page#^block-id]]`). */
export const NoteEmbeds = Node.create<NoteEmbedOptions>({
  name: noteLinkTypes.embed,
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addOptions() {
    return {
      spaceId: "",
      selfNoteId: "",
      embedChain: [],
      notes: () => [],
      watchNotes: () => () => {},
      acquireNote: () => Promise.resolve(undefined),
      previewExtensions: () => [],
      open: () => {},
    };
  },

  addAttributes: () => embedAttributes,

  parseHTML() {
    return [
      {
        tag: 'div[data-type="note-embed"]',
        getAttrs: (element: HTMLElement) => {
          if (element.getAttribute("data-space") !== this.options.spaceId) return false;
          const rawNote = element.getAttribute("data-note");
          const rawHeading = element.getAttribute("data-heading");
          const rawBlockId = element.getAttribute("data-block-id");
          if (rawBlockId !== null && !isValidBlockId(rawBlockId)) return false;
          if (rawNote !== null) return isUuid(rawNote) ? null : false;
          if (rawBlockId !== null) return null;
          return rawHeading !== null && rawHeading.trim() !== "" ? null : false;
        },
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const attrs = wikilinkAttrsOf(node.attrs);
    const linked = attrs.note === null ? undefined : this.options.notes().find((entry) => entry.id === attrs.note);
    const title = linked === undefined ? undefined : noteDisplayTitle(linked.title);
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-type": "note-embed", "data-space": this.options.spaceId }),
      formatEmbedMarkdown(attrs.note === null ? null : (title ?? "Deleted page"), attrs),
    ];
  },

  renderText({ node }) {
    const attrs = wikilinkAttrsOf(node.attrs);
    const linked = attrs.note === null ? undefined : this.options.notes().find((entry) => entry.id === attrs.note);
    const title = linked === undefined ? undefined : noteDisplayTitle(linked.title);
    return formatEmbedMarkdown(attrs.note === null ? null : (title ?? "Deleted page"), attrs);
  },

  addNodeView() {
    return embedView(this.options);
  },

  addInputRules() {
    return [
      new InputRule({
        // Converts typed `![[Page]]`, `![[Page#Heading]]`, `![[Page#^block-id]]`, `![[#Heading]]`, and
        // `![[#^block-id]]` into a `noteEmbed` block when closed with `]]`.
        find: /!\[\[([^\r\n[\]]+)\]\]$/,
        handler: ({ state, range, match }) => {
          if (insideLiteralMark(state, range.from, range.to)) return null;
          const parsed = parseWikilink(match[1] ?? "");
          if (parsed === undefined) return null;
          let noteId: string | null = null;
          if (parsed.target !== null) {
            const found = resolveNoteByTitle(this.options.notes(), parsed.target);
            if (found === undefined) return null;
            noteId = found.id;
          } else if (parsed.heading === null && parsed.blockId === null) {
            return null;
          }
          const embedNode = this.type.create({
            note: noteId,
            heading: parsed.heading,
            blockId: parsed.blockId,
          });
          const $from = state.doc.resolve(range.from);
          const $to = state.doc.resolve(range.to);
          if ($from.depth < 1) return null;
          for (let depth = $from.depth; depth >= 0; depth -= 1) {
            if ($from.node(depth).type.name === "table") return null;
          }
          const parentPos = $from.before();
          const $parent = state.doc.resolve(parentPos);
          const index = $parent.index();
          const wholeParagraph =
            $from.parent.type.name === "paragraph" &&
            $from.parentOffset === 0 &&
            $to.parentOffset === $from.parent.content.size;
          if (wholeParagraph && $parent.parent.canReplaceWith(index, index + 1, this.type)) {
            state.tr.replaceWith(parentPos, $from.after(), embedNode);
            return;
          }
          if (!$parent.parent.canReplaceWith(index + 1, index + 1, this.type)) return null;
          state.tr.delete(range.from, range.to);
          const insertAt = state.tr.mapping.map($from.after());
          state.tr.insert(insertAt, embedNode);
        },
      }),
    ];
  },
});

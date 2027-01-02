// The text-level Blocks and marks every Note can hold, beyond StarterKit's: Callouts, toggles, resizable Tables, to-dos
// with Obsidian's statuses, footnotes, hidden comments, LaTeX math, highlights, keys, sub- and superscript, web links,
// and a trailing line after the last Block. Hides how each keeps its look inside the strict Content-Security-Policy,
// which refuses inline `style` attributes, and which boxes may hold which.
import { attachmentBlockTypes, noteLinkTypes } from "@jukpo/core/note-doc";
import { Extension, type Extensions } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { Highlight as TiptapHighlight } from "@tiptap/extension-highlight";
import { Link } from "@tiptap/extension-link";
import { Table, TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import { TaskList } from "@tiptap/extension-task-list";
import { Fragment, Slice, type Node as ProseMirrorNode, type ResolvedPos } from "@tiptap/pm/model";
import { Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import { columnResizing, columnResizingPluginKey } from "@tiptap/pm/tables";
import StarterKit from "@tiptap/starter-kit";
import { isWebAddress } from "../../bridge";
import { HighlightedCodeBlock } from "../workspace/highlighted-code-block";
import type { BasePreviewOptions } from "./base-preview";
import { Callout } from "./callout";
import { Details } from "./details";
import { footnotes } from "./footnotes";
import { hiddenComments } from "./hidden-comments";
import { htmlMarks } from "./html-marks";
import { mathNodes } from "./math";
import type { QueryOptions } from "./query-preview";
import { ToDo } from "./to-dos";

// A table cell holds no box, neither a Table, a Callout, nor a toggle, whether typed, pasted, dropped, or turned into;
// a Callout or toggle may hold any of them, a Table included. The schema says so for what a cell or box holds itself,
// and `UnnestedBoxes` for a box a quote or list inside a cell would carry.
const unboxedBlocks =
  "paragraph | heading | bulletList | orderedList | taskList | blockquote | codeBlock | horizontalRule | " +
  "hiddenCommentBlock | mathBlock";
const mediaBlocks = `${attachmentBlockTypes.image} | ${attachmentBlockTypes.file}`;
const cellContent = `(${unboxedBlocks} | ${mediaBlocks})+`;
const boxContent = `(${unboxedBlocks} | ${mediaBlocks} | ${noteLinkTypes.embed} | table | callout | details)+`;
const boxes: ReadonlySet<string> = new Set(["table", "callout", "details", noteLinkTypes.embed]);

// Tiptap adds column resizing only to an editor that is editable when it is made, so a Reader made an Editor could not
// drag a column until the Note reopened. This adds it to every editor; prosemirror-tables ignores the mouse while the
// editor is read-only.
const ResizableTable = Table.extend({
  addProseMirrorPlugins() {
    const { cellMinWidth, lastColumnResizable, handleWidth } = this.options;
    const resizing = columnResizing({
      handleWidth,
      cellMinWidth,
      defaultCellMinWidth: cellMinWidth,
      lastColumnResizable,
      View: null,
    });
    const others = (this.parent?.() ?? []).filter((plugin) => plugin.spec.key !== columnResizingPluginKey);
    return [resizing, ...others];
  },
});

const Highlight = TiptapHighlight.configure({ multicolor: false });

function linkAt(doc: Transaction["doc"], pos: number): string | undefined {
  const $pos = doc.resolve(pos);
  const marks = [...(doc.nodeAt(pos)?.marks ?? []), ...$pos.marks()];
  const href: unknown = marks.find((mark) => mark.type.name === "link")?.attrs.href;
  return isWebAddress(href) ? href : undefined;
}

type WebLinkOptions = { open: (url: string) => void };

// Links hold only an `https:` address, so an address another Device wrote, such as `javascript:`, is never made into
// one. A Reader's click, or Cmd/Ctrl+click while editing, opens the page in the system browser.
const WebLink = Extension.create<WebLinkOptions>({
  name: "webLink",

  addOptions() {
    return { open: () => {} };
  },

  addExtensions() {
    const LinkMark = Link.extend({
      addAttributes: () => ({
        href: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("href") },
      }),
      renderHTML({ HTMLAttributes }) {
        const href: unknown = HTMLAttributes.href;
        return ["a", isWebAddress(href) ? { href, title: href } : {}, 0];
      },
    }).configure({
      openOnClick: false,
      autolink: true,
      defaultProtocol: "https",
      isAllowedUri: (uri) => isWebAddress(uri),
      shouldAutoLink: (uri) => isWebAddress(uri),
    });
    return [LinkMark];
  },

  addProseMirrorPlugins() {
    const { open } = this.options;
    return [
      new Plugin({
        props: {
          handleClick(view, pos, event) {
            if (view.editable && !event.metaKey && !event.ctrlKey) return false;
            const href = linkAt(view.state.doc, pos);
            if (href === undefined) return false;
            event.preventDefault();
            open(href);
            return true;
          },
        },
      }),
    ];
  },
});

function nestedBox(node: ProseMirrorNode, ancestors: readonly string[]): boolean {
  return boxes.has(node.type.name) && ancestors.includes("table");
}

function unboxedContent(box: ProseMirrorNode): Fragment {
  if (box.type.name === noteLinkTypes.embed) {
    const { schema } = box.type;
    const paragraphType = schema.nodes.paragraph;
    if (paragraphType === undefined) return Fragment.empty;
    const mentionType = schema.nodes[noteLinkTypes.mention];
    if (mentionType !== undefined) {
      const mention = mentionType.create({
        note: box.attrs.note ?? null,
        heading: box.attrs.heading ?? null,
        blockId: box.attrs.blockId ?? null,
      });
      return Fragment.from(paragraphType.create(null, mention));
    }
    return Fragment.from(paragraphType.create());
  }
  if (box.type.name !== "table") return box.content;
  const blocks: ProseMirrorNode[] = [];
  box.forEach((row) => row.forEach((cell) => cell.forEach((block) => blocks.push(block))));
  return Fragment.from(blocks);
}

function withUnnestedBoxes(tr: Transaction): Transaction | null {
  let changed = false;
  // Each pass unboxes the outermost nested boxes; what they held may bring another, so passes go on until none is left.
  for (;;) {
    const nested: { pos: number; node: ProseMirrorNode }[] = [];
    const walk = (parent: ProseMirrorNode, start: number, ancestors: readonly string[]) => {
      parent.forEach((node, offset) => {
        const pos = start + offset;
        if (nestedBox(node, ancestors)) nested.push({ pos, node });
        else if (!node.isTextblock && !node.isLeaf) walk(node, pos + 1, [...ancestors, node.type.name]);
      });
    };
    walk(tr.doc, 0, []);
    if (nested.length === 0) return changed ? tr : null;
    for (const { pos, node } of nested.toReversed()) tr.replaceWith(pos, pos + node.nodeSize, unboxedContent(node));
    changed = true;
  }
}

// ProseMirror fits a nested box by opening a quote around it and whatever follows, so a quote that opens with one is
// dropped as well.
function unnestedContent(content: Fragment, ancestors: readonly string[]): Fragment {
  const nodes: ProseMirrorNode[] = [];
  const keep = (fragment: Fragment) => fragment.forEach((node) => nodes.push(node));
  content.forEach((node) => {
    const opening = node.firstChild;
    if (node.type.name === "blockquote" && opening !== null && nestedBox(opening, ancestors)) {
      keep(unnestedContent(node.content, ancestors));
    } else if (nestedBox(node, ancestors)) {
      keep(unnestedContent(unboxedContent(node), ancestors));
    } else if (node.isTextblock || node.isLeaf) {
      nodes.push(node);
    } else {
      nodes.push(node.copy(unnestedContent(node.content, [...ancestors, node.type.name])));
    }
  });
  return Fragment.from(nodes);
}

// What a paste lands inside. A lone Table pasted into a Table fills its cells, as prosemirror-tables pastes it, so it
// lands nowhere and only boxes inside its own cells give way.
function pasteAncestors(slice: Slice, $from: ResolvedPos): string[] {
  if (slice.content.childCount === 1 && slice.content.firstChild?.type.name === "table") return [];
  return Array.from({ length: $from.depth }, (_, depth) => $from.node(depth + 1).type.name);
}

// Unboxes a pasted box before it lands, so no quote ProseMirror opened to fit it is left behind. `appendTransaction`
// catches a box that slips past the schema some other way, such as a dropped one, following only the writer's own
// edits, as `LastLine` does.
const UnnestedBoxes = Extension.create({
  name: "unnestedBoxes",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _before, state) => {
          const edited = transactions.some((tr) => tr.docChanged && !isChangeOrigin(tr));
          return edited ? withUnnestedBoxes(state.tr) : null;
        },
        props: {
          transformPasted: (slice, view) => {
            const content = unnestedContent(slice.content, pasteAncestors(slice, view.state.selection.$from));
            if (content.eq(slice.content)) return slice;
            const open = Slice.maxOpen(content);
            return new Slice(content, Math.min(slice.openStart, open.openStart), Math.min(slice.openEnd, open.openEnd));
          },
        },
      }),
    ];
  },
});

function withLastLine(tr: Transaction): Transaction | null {
  const { doc } = tr;
  const line = doc.type.schema.nodes.paragraph;
  if (line === undefined || doc.lastChild?.type === line) return null;
  return tr.insert(doc.content.size, line.create());
}

// A Note ends in a line of text, so a click below its last Block, such as an image or a table, always finds somewhere
// to type. The line follows the writer's own edit or click, never opening a Note or another Device's change, which
// would save a change nobody made.
const LastLine = Extension.create({
  name: "lastLine",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _before, state) => {
          const edited = transactions.some((tr) => tr.docChanged && !isChangeOrigin(tr));
          return edited ? withLastLine(state.tr) : null;
        },
        props: {
          handleDOMEvents: {
            mousedown(view, event) {
              const { doc } = view.state;
              const last = doc.lastChild;
              const shown = last === null ? null : view.nodeDOM(doc.content.size - last.nodeSize);
              const below = shown instanceof HTMLElement && event.clientY > shown.getBoundingClientRect().bottom;
              const tr = below && event.button === 0 && view.editable ? withLastLine(view.state.tr) : null;
              if (tr === null) return false;
              event.preventDefault();
              view.dispatch(tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1)));
              view.focus();
              return true;
            },
          },
        },
      }),
    ];
  },
});

/** Every text-level Block and mark a Note holds; `openLink` opens a web link the writer follows. */
export function textBlocks(
  openLink: (url: string) => void,
  query?: QueryOptions,
  base?: BasePreviewOptions,
): Extensions {
  return [
    StarterKit.configure({
      undoRedo: false,
      codeBlock: false,
      link: false,
      trailingNode: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
    }),
    query === undefined && base === undefined ? HighlightedCodeBlock : HighlightedCodeBlock.configure({ query, base }),
    TaskList,
    ToDo.configure({ nested: true }),
    Callout.extend({ content: boxContent }),
    Details.extend({ content: boxContent }),
    ...hiddenComments,
    ...footnotes,
    ...mathNodes,
    TableKit.configure({ table: false, tableCell: false, tableHeader: false }),
    TableCell.extend({ content: cellContent }),
    TableHeader.extend({ content: cellContent }),
    ResizableTable.configure({ resizable: true, cellMinWidth: 60 }),
    UnnestedBoxes,
    Highlight,
    ...htmlMarks,
    WebLink.configure({ open: openLink }),
    LastLine,
  ];
}

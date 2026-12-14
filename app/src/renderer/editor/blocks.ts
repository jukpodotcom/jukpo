// The text-level Blocks and marks every Note can hold, beyond StarterKit's: Callouts, resizable Tables, to-dos typed as
// Markdown, highlights, web links, and a trailing line after the last Block. Hides how each keeps its look inside the
// strict Content-Security-Policy, which refuses inline `style` attributes, and how boxes are kept from nesting.
import { attachmentBlockTypes } from "@jukpo/core/note-doc";
import { Extension, InputRule, isNodeActive, mergeAttributes, Node, type Extensions } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { Highlight as TiptapHighlight } from "@tiptap/extension-highlight";
import { Link } from "@tiptap/extension-link";
import { Table, TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";
import { Fragment, Slice, type Node as ProseMirrorNode, type ResolvedPos } from "@tiptap/pm/model";
import { Plugin, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { columnResizing, columnResizingPluginKey } from "@tiptap/pm/tables";
import StarterKit from "@tiptap/starter-kit";
import { isWebAddress } from "../../bridge";
import { HighlightedCodeBlock } from "../workspace/highlighted-code-block";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      /** Wraps the selected Blocks in a Callout; refused inside a table or another Callout. */
      setCallout: () => ReturnType;
    };
  }
}

// Boxes never nest, whether typed, pasted, dropped, or turned into: a table cell holds neither a Table nor a Callout,
// and a Callout holds no Callout. The schema says so for what a cell or Callout holds itself, and `UnnestedBoxes` for
// a box a quote or list inside it would carry.
const unboxedBlocks =
  "paragraph | heading | bulletList | orderedList | taskList | blockquote | codeBlock | horizontalRule";
const mediaBlocks = `${attachmentBlockTypes.image} | ${attachmentBlockTypes.file}`;
const cellContent = `(${unboxedBlocks} | ${mediaBlocks})+`;
const calloutContent = `(${unboxedBlocks} | ${mediaBlocks} | table)+`;

/** The icons a Callout offers in its picker. */
export const calloutIcons = ["💡", "📌", "⚠️", "❗", "✅", "ℹ️", "🔥", "📝", "❤️", "🎉"] as const;

const Callout = Node.create({
  name: "callout",
  group: "block",
  content: calloutContent,
  defining: true,

  addAttributes() {
    return {
      icon: {
        default: "💡",
        parseHTML: (element) => element.getAttribute("data-icon") ?? "💡",
        renderHTML: (attributes) => ({ "data-icon": attributes.icon }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "callout" }), 0];
  },

  addCommands() {
    return {
      setCallout:
        () =>
        ({ state, commands }) =>
          !isNodeActive(state, "table") && !isNodeActive(state, this.name) && commands.wrapIn(this.name),
    };
  },

  // Backspace at the start of a Callout, or Enter on its empty last line, steps out of it, as in a list.
  addKeyboardShortcuts() {
    const lineInCallout = (editor: { state: EditorState }) => {
      const { selection } = editor.state;
      const { $from } = selection;
      if (!selection.empty || $from.depth < 2 || $from.node(-1).type !== this.type) return undefined;
      return { $from, index: $from.index(-1), lines: $from.node(-1).childCount };
    };
    return {
      Backspace: ({ editor }) => {
        const line = lineInCallout(editor);
        if (line === undefined || line.index !== 0 || line.$from.parentOffset !== 0) return false;
        return editor.commands.lift(this.name);
      },
      Enter: ({ editor }) => {
        const line = lineInCallout(editor);
        if (line === undefined || line.index !== line.lines - 1) return false;
        const { parent } = line.$from;
        if (parent.type.name !== "paragraph" || parent.content.size > 0) return false;
        return editor.commands.lift(this.name);
      },
    };
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("div");
      dom.dataset.type = "callout";
      const icon = document.createElement("button");
      icon.type = "button";
      icon.className = "callout-icon";
      icon.contentEditable = "false";
      icon.setAttribute("aria-label", "Change callout icon");
      icon.setAttribute("aria-haspopup", "menu");
      const content = document.createElement("div");
      content.className = "callout-content";
      const picker = document.createElement("div");
      picker.className = "callout-picker";
      picker.contentEditable = "false";
      picker.setAttribute("role", "menu");
      picker.setAttribute("aria-label", "Callout icons");
      picker.hidden = true;
      for (const choice of calloutIcons) {
        const option = document.createElement("button");
        option.type = "button";
        option.textContent = choice;
        option.setAttribute("role", "menuitem");
        option.setAttribute("aria-label", choice);
        option.addEventListener("mousedown", (event) => event.preventDefault());
        option.addEventListener("click", () => {
          picker.hidden = true;
          const pos = getPos();
          if (typeof pos !== "number" || !editor.isEditable) return;
          editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "icon", choice));
        });
        picker.append(option);
      }
      const close = (event: Event) => {
        if (event.target instanceof globalThis.Node && dom.contains(event.target)) return;
        picker.hidden = true;
      };
      icon.addEventListener("mousedown", (event) => event.preventDefault());
      icon.addEventListener("click", () => {
        picker.hidden = !picker.hidden || !editor.isEditable;
      });
      document.addEventListener("mousedown", close);
      const show = (current: typeof node) => {
        icon.textContent = String(current.attrs.icon);
      };
      show(node);
      dom.append(icon, content, picker);
      return {
        dom,
        contentDOM: content,
        stopEvent: (event) => event.target instanceof globalThis.Node && !content.contains(event.target),
        ignoreMutation: (mutation) => mutation.type !== "selection" && !content.contains(mutation.target),
        update: (updated) => {
          if (updated.type !== node.type) return false;
          show(updated);
          return true;
        },
        destroy: () => document.removeEventListener("mousedown", close),
      };
    };
  },
});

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

// Markdown writes a to-do as a bullet starting "[ ] ", so typing "[ ] " or "[x] " at the start of a bullet turns that
// one bullet into a to-do, splitting the list around it, and at the start of a to-do ticks it or not.
const ToDo = TaskItem.extend({
  addInputRules() {
    const bulletToDo = new InputRule({
      find: /^\s*\[([ x])?\]\s$/,
      handler: ({ state, range, match }) => {
        const { tr } = state;
        const $start = tr.doc.resolve(range.from);
        const { taskList } = state.schema.nodes;
        const firstLine = $start.depth >= 2 && $start.index(-1) === 0;
        const checked = match[1] === "x";
        if (firstLine && $start.node(-1).type === this.type) {
          tr.delete(range.from, range.to).setNodeAttribute($start.before(-1), "checked", checked);
          return;
        }
        const inBullet = firstLine && $start.node(-1).type.name === "listItem";
        if (taskList === undefined || !inBullet || $start.node(-2).type.name !== "bulletList") return null;
        const list = $start.node(-2);
        const index = $start.index(-2);
        const line = $start.parent.cut(range.to - $start.start());
        const content = $start.node(-1).content.replaceChild(0, line);
        const bullets = (from: number, to: number) => list.copy(Fragment.from(list.children.slice(from, to)));
        const before = index > 0 ? [bullets(0, index)] : [];
        const after = index < list.childCount - 1 ? [bullets(index + 1, list.childCount)] : [];
        const toDo = taskList.create(null, this.type.create({ checked }, content));
        const listStart = $start.before(-2);
        const toDoStart = listStart + (before[0]?.nodeSize ?? 0);
        tr.replaceWith(listStart, $start.after(-2), [...before, toDo, ...after]);
        const joins = tr.steps.length;
        // A to-do list right before or after takes the new to-do in, as TaskItem's own rule does.
        const betweenToDos = (pos: number) => {
          const $pos = tr.doc.resolve(pos);
          return $pos.nodeBefore?.type === taskList && $pos.nodeAfter?.type === taskList;
        };
        const toDoEnd = toDoStart + toDo.nodeSize;
        if (betweenToDos(toDoEnd)) tr.join(toDoEnd);
        if (betweenToDos(toDoStart)) tr.join(toDoStart);
        tr.setSelection(TextSelection.create(tr.doc, tr.mapping.slice(joins).map(toDoStart + 3)));
      },
    });
    return [bulletToDo, ...(this.parent?.() ?? [])];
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
  if (node.type.name === "table") return ancestors.includes("table");
  if (node.type.name === "callout") return ancestors.includes("table") || ancestors.includes("callout");
  return false;
}

function unboxedContent(box: ProseMirrorNode): Fragment {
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

/**
 * Where the Block that started at `pos` starts once `transaction` has applied, or undefined when the transaction removed
 * it or made it another kind of Block, as another Device's change can while the writer is acting on it.
 */
export function followBlock(transaction: Transaction, pos: number): number | undefined {
  const was = transaction.before.nodeAt(pos);
  const mapped = transaction.mapping.mapResult(pos);
  const block = mapped.deleted ? null : transaction.doc.nodeAt(mapped.pos);
  return block !== null && block.type === was?.type ? mapped.pos : undefined;
}

/** Every text-level Block and mark a Note holds; `openLink` opens a web link the writer follows. */
export function textBlocks(openLink: (url: string) => void): Extensions {
  return [
    StarterKit.configure({
      undoRedo: false,
      codeBlock: false,
      link: false,
      trailingNode: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
    }),
    HighlightedCodeBlock,
    TaskList,
    ToDo.configure({ nested: true }),
    Callout,
    TableKit.configure({ table: false, tableCell: false, tableHeader: false }),
    TableCell.extend({ content: cellContent }),
    TableHeader.extend({ content: cellContent }),
    ResizableTable.configure({ resizable: true, cellMinWidth: 60 }),
    UnnestedBoxes,
    Highlight,
    WebLink.configure({ open: openLink }),
    LastLine,
  ];
}

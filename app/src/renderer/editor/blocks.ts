// The text-level Blocks and marks every Note can hold, beyond StarterKit's: Callouts, resizable Tables, to-dos typed as
// Markdown, colored highlights, web links, and a trailing line after the last Block. Hides how each keeps its look
// inside the strict Content-Security-Policy, which refuses inline `style` attributes.
import { Extension, InputRule, isNodeActive, mergeAttributes, Node, type Extensions } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { Highlight as TiptapHighlight } from "@tiptap/extension-highlight";
import { Link } from "@tiptap/extension-link";
import { Table, TableKit } from "@tiptap/extension-table";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";
import { Fragment } from "@tiptap/pm/model";
import { Plugin, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { columnResizing, columnResizingPluginKey } from "@tiptap/pm/tables";
import StarterKit from "@tiptap/starter-kit";
import { isWebAddress, spaceColors, type SpaceColor } from "../../bridge";
import { HighlightedCodeBlock } from "../workspace/highlighted-code-block";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      /** Wraps the selected Blocks in a Callout; refused inside a table or another Callout. */
      setCallout: () => ReturnType;
    };
  }
}

/** The icons a Callout offers in its picker. */
export const calloutIcons = ["💡", "📌", "⚠️", "❗", "✅", "ℹ️", "🔥", "📝", "❤️", "🎉"] as const;

const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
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

/** Highlight colors by stored name, the Flynt accents; editor-styles.css paints each, so no inline style is written. */
export const highlightColors: readonly SpaceColor[] = spaceColors;

// Names the first highlights were stored under, before they took the Flynt accents.
const legacyHighlightColors: Readonly<Record<string, SpaceColor>> = {
  yellow: "amber",
  green: "fern",
  blue: "delft",
  pink: "rose",
  purple: "iris",
};

// The stored color a Note or a paste names, or amber for one jukpo does not paint.
function highlightColor(value: unknown): SpaceColor {
  if (typeof value !== "string") return "amber";
  return highlightColors.find((color) => color === value) ?? legacyHighlightColors[value] ?? "amber";
}

const Highlight = TiptapHighlight.extend({
  addAttributes() {
    return {
      color: {
        default: "amber",
        parseHTML: (element: HTMLElement) => highlightColor(element.getAttribute("data-color")),
        renderHTML: (attributes: Record<string, unknown>) => ({ "data-color": highlightColor(attributes.color) }),
      },
    };
  },
}).configure({ multicolor: true });

/** The `https:` link under `pos`, if any. */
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

// `tr` with an empty paragraph after the Note's last Block, or null when the last Block already is one.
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
    TableKit.configure({ table: false }),
    ResizableTable.configure({ resizable: true, cellMinWidth: 60 }),
    Highlight,
    WebLink.configure({ open: openLink }),
    LastLine,
  ];
}

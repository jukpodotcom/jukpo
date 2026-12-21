// Footnotes as Obsidian writes them: a reference `[^1]` or `[^nota]` whose text is a `[^1]: ...` definition Block,
// usually at the end of the Page, and an inline footnote `^[...]` that holds its own text. Hides how a reference finds
// or adds its definition, and the popover that shows and edits an inline footnote's text.
import { resolveFootnoteLabels, type FootnoteItem, type FootnoteLabelResolver } from "@jukpo/core/note-doc";
import { mergeAttributes, Node, InputRule, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import { blockMenu } from "./block-menu";
import { stepOutKeys } from "./step-out";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    footnoteRef: {
      /** Adds the next numbered footnote at the cursor and its empty definition, and moves the cursor into it. */
      insertFootnote: () => ReturnType;
    };
  }
}

const refName = "footnoteRef";
const definitionName = "footnoteDef";

function idOf(node: ProseMirrorNode | null): string | null {
  const id: unknown = node?.attrs.id;
  return typeof id === "string" && id !== "" ? id : null;
}

const labelCache = new WeakMap<ProseMirrorNode, FootnoteLabelResolver>();

function labelResolver(doc: ProseMirrorNode): FootnoteLabelResolver {
  const cached = labelCache.get(doc);
  if (cached !== undefined) return cached;
  const items: FootnoteItem[] = [];
  doc.descendants((node) => {
    if (node.type.name !== refName && node.type.name !== definitionName) return true;
    if (node.attrs.inline === true) return true;
    const label = typeof node.attrs.label === "string" ? node.attrs.label : "";
    items.push({ kind: node.type.name === refName ? "ref" : "def", label, id: idOf(node) });
    return true;
  });
  const resolver = resolveFootnoteLabels(items);
  labelCache.set(doc, resolver);
  return resolver;
}

function resolvedLabel(doc: ProseMirrorNode, node: ProseMirrorNode): string {
  const label = typeof node.attrs.label === "string" ? node.attrs.label : "";
  if (node.attrs.inline === true) return "*";
  const kind = node.type.name === refName ? "ref" : "def";
  return labelResolver(doc).labelOf({ kind, label, id: idOf(node) });
}

/**
 * The position of the definition Block matching `id` (exact match when `id` is set) or the resolved display label
 * `displayLabel` (for manual ID-less references), if the Page has one.
 */
function definitionAt(doc: ProseMirrorNode, displayLabel: string, id?: string | null): number | undefined {
  let found: number | undefined;
  doc.descendants((node, pos) => {
    if (found !== undefined || node.type.name !== definitionName) return found === undefined;
    if (id !== undefined && id !== null && id !== "") {
      if (idOf(node) === id) found = pos;
      return false;
    }
    if (resolvedLabel(doc, node) === displayLabel) found = pos;
    return false;
  });
  return found;
}

// One more than the highest displayed footnote number, so a new one never steals a merged footnote's number.
function nextLabel(doc: ProseMirrorNode): string {
  let highest = 0;
  doc.descendants((node) => {
    const named = (node.type.name === refName && node.attrs.inline !== true) || node.type.name === definitionName;
    if (!named) return;
    const label = resolvedLabel(doc, node);
    if (/^\d+$/.test(label)) highest = Math.max(highest, Number(label));
  });
  return String(highest + 1);
}

// Adds an empty definition of `label` after the Page's last one, or at its end, and puts the cursor in it.
function addDefinition(tr: Transaction, label: string, id: string | null = null): Transaction {
  const { doc } = tr;
  const { schema } = doc.type;
  const definition = schema.nodes[definitionName];
  const line = schema.nodes.paragraph;
  if (definition === undefined || line === undefined) return tr;
  let at = doc.content.size;
  doc.forEach((node, offset) => {
    if (node.type === definition) at = offset + node.nodeSize;
  });
  const last = doc.lastChild;
  const endsEmpty = last !== null && last.type === line && last.content.size === 0;
  if (at === doc.content.size && endsEmpty) at -= last.nodeSize;
  tr.insert(at, definition.create({ label, id }, line.create()));
  return tr.setSelection(TextSelection.create(tr.doc, at + 2)).scrollIntoView();
}

// Moves to the definition of `label`: the cursor goes into it while editing, and a Reader's view scrolls to it.
function showDefinition(editor: Editor, pos: number): void {
  const { view } = editor;
  if (editor.isEditable) {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 2)).scrollIntoView());
    view.focus();
    return;
  }
  const shown = view.nodeDOM(pos);
  if (shown instanceof HTMLElement && typeof shown.scrollIntoView === "function") {
    shown.scrollIntoView({ block: "center" });
  }
}

const FootnoteRef = Node.create({
  name: refName,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      label: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-label") ?? "",
        renderHTML: (attributes) => ({ "data-label": attributes.label }),
      },
      id: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-footnote-id"),
        renderHTML: (attributes) =>
          typeof attributes.id === "string" && attributes.id !== "" ? { "data-footnote-id": attributes.id } : {},
      },
      inline: {
        default: false,
        parseHTML: (element) => element.getAttribute("data-inline") === "true",
        renderHTML: (attributes) => ({ "data-inline": String(attributes.inline === true) }),
      },
      content: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-content") ?? "",
        renderHTML: (attributes) => (attributes.content === "" ? {} : { "data-content": attributes.content }),
      },
    };
  },

  parseHTML() {
    return [{ tag: `span[data-type="${refName}"]` }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-type": refName }), shownLabel(node)];
  },

  renderText({ node }) {
    const { label, inline, content } = node.attrs;
    return inline === true ? `^[${String(content)}]` : `[^${String(label)}]`;
  },

  addCommands() {
    return {
      insertFootnote:
        () =>
        ({ state, tr, dispatch }) => {
          const label = nextLabel(state.doc);
          const id = crypto.randomUUID();
          if (dispatch !== undefined)
            addDefinition(tr.replaceSelectionWith(this.type.create({ label, id })), label, id);
          return true;
        },
    };
  },

  addInputRules() {
    const replaced = (
      find: RegExp,
      attributes: (match: RegExpMatchArray, doc: ProseMirrorNode) => Record<string, unknown>,
    ) =>
      new InputRule({
        find,
        handler: ({ state, range, match }) => {
          state.tr.replaceWith(range.from, range.to, this.type.create(attributes(match, state.doc)));
        },
      });
    return [
      replaced(/\[\^([A-Za-z0-9_-]+)\]$/, (match, doc) => {
        const label = match[1] ?? "";
        const existingPos = definitionAt(doc, label, null);
        const existingId = existingPos === undefined ? null : idOf(doc.nodeAt(existingPos));
        return { label, id: existingId };
      }),
      replaced(/\^\[([^\]]+)\]$/, (match) => ({ inline: true, content: match[1] })),
    ];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("span");
      dom.dataset.type = refName;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "footnote-ref";
      const popover = document.createElement("span");
      popover.className = "footnote-popover";
      popover.setAttribute("role", "dialog");
      popover.setAttribute("aria-label", "Footnote");
      popover.hidden = true;
      const text = document.createElement("textarea");
      text.className = "footnote-text";
      text.rows = 3;
      text.setAttribute("aria-label", "Footnote text");
      popover.append(text);
      const missing = blockMenu("Footnote", dom);
      dom.append(button, popover, missing.element);
      let shown = node;

      const draw = () => {
        const { inline, content } = shown.attrs;
        const label = inline === true ? "*" : resolvedLabel(editor.state.doc, shown);
        button.textContent = label;
        button.setAttribute("aria-label", inline === true ? "Inline footnote" : `Footnote ${label}`);
        button.setAttribute("aria-haspopup", inline === true ? "dialog" : "menu");
        button.setAttribute("aria-expanded", String(!popover.hidden));
        text.readOnly = !editor.isEditable;
        if (!editor.isEditable) missing.close();
        if (document.activeElement !== text) text.value = typeof content === "string" ? content : "";
      };

      const pressedOutside = (event: Event) => {
        if (!(event.target instanceof globalThis.Node && dom.contains(event.target))) closePopover();
      };
      const escaped = (event: KeyboardEvent) => {
        if (event.key === "Escape") closePopover();
      };
      function closePopover(): void {
        if (popover.hidden) return;
        popover.hidden = true;
        document.removeEventListener("mousedown", pressedOutside);
        document.removeEventListener("keydown", escaped);
        draw();
      }
      const openPopover = () => {
        popover.hidden = false;
        document.addEventListener("mousedown", pressedOutside);
        document.addEventListener("keydown", escaped);
        draw();
        if (editor.isEditable) text.focus();
      };

      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", () => {
        const label: unknown = shown.attrs.label;
        if (shown.attrs.inline === true) {
          if (popover.hidden) openPopover();
          else closePopover();
          return;
        }
        if (typeof label !== "string") return;
        const id = idOf(shown);
        const display = resolvedLabel(editor.state.doc, shown);
        const definition = definitionAt(editor.state.doc, display, id);
        if (definition !== undefined) {
          showDefinition(editor, definition);
          return;
        }
        if (!editor.isEditable) return;
        missing.toggle([
          [
            {
              label: `Add footnote [^${display}]`,
              checked: false,
              pick: () => {
                if (!editor.isEditable) return;
                const currentDisplay = resolvedLabel(editor.state.doc, shown);
                const existing = definitionAt(editor.state.doc, currentDisplay, id);
                if (existing !== undefined) {
                  showDefinition(editor, existing);
                  return;
                }
                editor.view.dispatch(addDefinition(editor.state.tr, currentDisplay, id));
                editor.view.focus();
              },
            },
          ],
        ]);
      });
      text.addEventListener("input", () => {
        const pos = getPos();
        if (typeof pos !== "number" || !editor.isEditable) return;
        editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "content", text.value));
      });
      text.addEventListener("blur", draw);
      editor.on("update", draw);
      draw();

      return {
        dom,
        stopEvent: (event) => event.target instanceof globalThis.Node && dom.contains(event.target),
        ignoreMutation: () => true,
        update: (updated) => {
          if (updated.type !== node.type) return false;
          shown = updated;
          draw();
          return true;
        },
        destroy: () => {
          editor.off("update", draw);
          closePopover();
          missing.close();
        },
      };
    };
  },
});

function shownLabel(node: ProseMirrorNode): string {
  const label: unknown = node.attrs.label;
  return node.attrs.inline === true ? "*" : typeof label === "string" ? label : "";
}

const FootnoteDef = Node.create({
  name: definitionName,
  group: "block",
  content: "paragraph+",
  defining: true,

  addAttributes() {
    return {
      label: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-label") ?? "",
        renderHTML: (attributes) => ({ "data-label": attributes.label }),
      },
      id: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-footnote-id"),
        renderHTML: (attributes) =>
          typeof attributes.id === "string" && attributes.id !== "" ? { "data-footnote-id": attributes.id } : {},
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: `div[data-type="${definitionName}"]`,
        contentElement: (node) => {
          if (!(node instanceof HTMLElement)) return document.createElement("div");
          const body = node.querySelector(":scope > .footnote-body");
          if (body instanceof HTMLElement) return body;
          const fallback = document.createElement("div");
          for (const child of node.childNodes) {
            if (!(child instanceof HTMLElement && child.classList.contains("footnote-label"))) {
              fallback.append(child.cloneNode(true));
            }
          }
          return fallback;
        },
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-type": definitionName }),
      ["span", { class: "footnote-label", contenteditable: "false" }, `[^${String(node.attrs.label)}]`],
      ["div", { class: "footnote-body" }, 0],
    ];
  },

  addKeyboardShortcuts() {
    return stepOutKeys(this.name);
  },

  addNodeView() {
    return ({ node, editor }) => {
      const dom = document.createElement("div");
      dom.dataset.type = definitionName;
      const badge = document.createElement("span");
      badge.className = "footnote-label";
      badge.contentEditable = "false";
      const body = document.createElement("div");
      body.className = "footnote-body";
      dom.append(badge, body);
      let shown = node;
      const draw = () => {
        const label = resolvedLabel(editor.state.doc, shown);
        dom.dataset.label = label;
        badge.textContent = `[^${label}]`;
      };
      editor.on("update", draw);
      draw();
      return {
        dom,
        contentDOM: body,
        ignoreMutation: (mutation) => mutation.type !== "selection" && !body.contains(mutation.target),
        update: (updated) => {
          if (updated.type !== node.type) return false;
          shown = updated;
          draw();
          return true;
        },
        destroy: () => editor.off("update", draw),
      };
    };
  },
});

/** The footnote reference, inline or not, and the footnote definition Block. */
export const footnotes = [FootnoteRef, FootnoteDef];

// The toggle Block (`details`): a summary line that opens and closes the Blocks under it, as Markdown writes
// `<details><summary>`. Hides its header's controls and how a Reader opens or closes a toggle on their own screen only,
// while an Editor's choice is saved in the Page.
import { isNodeActive, mergeAttributes, Node, wrappingInputRule } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { stepOutKeys } from "./step-out";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    details: {
      /** Wraps the selected Blocks in an open toggle; refused inside a table. */
      setDetails: () => ReturnType;
    };
  }
}

// A toggle's Blocks, from its own copy or from `<details>` another app wrote, leaving out the summary either way.
function detailsContent(node: globalThis.Node): HTMLElement {
  if (!(node instanceof HTMLElement)) return document.createElement("div");
  const own = node.querySelector(":scope > .details-content");
  if (own instanceof HTMLElement) return own;
  const content = document.createElement("div");
  for (const child of node.childNodes) {
    if (!(child instanceof HTMLElement && child.tagName === "SUMMARY")) content.append(child.cloneNode(true));
  }
  return content;
}

/** A toggle; `blocks.ts` narrows the Blocks it holds, as it does for its other boxes. */
export const Details = Node.create({
  name: "details",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      summary: {
        default: "",
        parseHTML: (element) => element.querySelector(":scope > summary")?.textContent ?? "",
        renderHTML: () => ({}),
      },
      open: {
        default: true,
        parseHTML: (element) => element.hasAttribute("open"),
        renderHTML: (attributes) => (attributes.open === true ? { open: "" } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "details", contentElement: detailsContent }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const summary: unknown = node.attrs.summary;
    return [
      "details",
      mergeAttributes(HTMLAttributes),
      ["summary", typeof summary === "string" ? summary : ""],
      ["div", { class: "details-content" }, 0],
    ];
  },

  addCommands() {
    return {
      setDetails:
        () =>
        ({ state, commands }) =>
          !isNodeActive(state, "table") && commands.wrapIn(this.name),
    };
  },

  addInputRules() {
    return [wrappingInputRule({ find: /^>>>\s$/, type: this.type })];
  },

  addKeyboardShortcuts() {
    return stepOutKeys(this.name);
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("div");
      dom.dataset.type = "details";
      const header = document.createElement("div");
      header.className = "details-header";
      header.contentEditable = "false";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "details-toggle";
      const summary = document.createElement("input");
      summary.type = "text";
      summary.className = "details-summary";
      summary.placeholder = "Toggle";
      summary.setAttribute("aria-label", "Toggle summary");
      const content = document.createElement("div");
      content.className = "details-content";
      header.append(toggle, summary);
      dom.append(header, content);

      let shown = node;
      // A Reader opens or closes only their own view, starting from how the Page was saved.
      let readerOpen: { saved: boolean; open: boolean } | undefined;
      const savedOpen = () => shown.attrs.open !== false;

      const write = (name: string, value: unknown) => {
        const pos = getPos();
        if (typeof pos !== "number" || !editor.isEditable) return;
        editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, name, value));
      };

      const draw = () => {
        const editable = editor.isEditable;
        if (editable || readerOpen?.saved !== savedOpen()) {
          readerOpen = editable ? undefined : { saved: savedOpen(), open: savedOpen() };
        }
        const open = readerOpen?.open ?? savedOpen();
        dom.dataset.open = String(open);
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-label", open ? "Close toggle" : "Open toggle");
        summary.disabled = !editable;
        const words: unknown = shown.attrs.summary;
        if (document.activeElement !== summary) summary.value = typeof words === "string" ? words : "";
      };

      toggle.addEventListener("mousedown", (event) => event.preventDefault());
      toggle.addEventListener("click", () => {
        if (readerOpen === undefined) {
          write("open", !savedOpen());
          return;
        }
        readerOpen.open = !readerOpen.open;
        draw();
      });
      summary.addEventListener("input", () => write("summary", summary.value));
      summary.addEventListener("keydown", (event) => {
        const pos = getPos();
        if ((event.key !== "Enter" && event.key !== "ArrowDown") || typeof pos !== "number") return;
        event.preventDefault();
        const { state } = editor;
        const tr = savedOpen() ? state.tr : state.tr.setNodeAttribute(pos, "open", true);
        editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1))));
        editor.view.focus();
      });
      summary.addEventListener("blur", draw);
      editor.on("update", draw);
      draw();

      return {
        dom,
        contentDOM: content,
        stopEvent: (event) => event.target instanceof globalThis.Node && !content.contains(event.target),
        ignoreMutation: (mutation) => mutation.type !== "selection" && !content.contains(mutation.target),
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

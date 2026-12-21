// The Callout Block: a typed, titled, optionally folding box of Blocks, as Obsidian writes `> [!type]- Title`. Hides
// its header's controls and how folding works for a Reader, who folds a Callout on their own screen only, while an
// Editor's fold is saved in the Page.
import { calloutOf, calloutTypes, type CalloutFold, type CalloutType } from "@jukpo/core/callout";
import { isNodeActive, mergeAttributes, Node } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { mount, unmount } from "svelte";
import Icon from "../workspace/Icon.svelte";
import { blockMenu } from "./block-menu";
import { createCollapseState, relocateSelectionOutside, stepOutKeys } from "./step-out";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      /** Wraps the selected Blocks in a Note Callout; refused inside a table. */
      setCallout: () => ReturnType;
    };
  }
}

/** The Lucide icon each Callout type shows, as in Obsidian. */
export const calloutTypeIcons: Readonly<Record<CalloutType, string>> = {
  note: "pencil",
  abstract: "clipboard-list",
  info: "info",
  todo: "circle-check",
  tip: "flame",
  success: "check",
  question: "circle-help",
  warning: "triangle-alert",
  failure: "x",
  danger: "zap",
  bug: "bug",
  example: "list",
  quote: "quote",
};

const foldChoices: readonly { label: string; fold: CalloutFold }[] = [
  { label: "Not foldable", fold: null },
  { label: "Foldable, open", fold: "open" },
  { label: "Foldable, closed", fold: "closed" },
];

/** The name a Callout type goes by, such as "Warning", which also stands in for an empty title. */
export function calloutTypeLabel(type: CalloutType): string {
  return `${type.charAt(0).toUpperCase()}${type.slice(1)}`;
}

function foldOf(element: HTMLElement): CalloutFold {
  const fold = element.getAttribute("data-fold");
  return fold === "open" || fold === "closed" ? fold : null;
}

/** A Callout; `blocks.ts` narrows the Blocks it holds, as it does for its other boxes. */
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      calloutType: {
        default: "note",
        parseHTML: (element) => element.getAttribute("data-callout-type") ?? "note",
        renderHTML: (attributes) => ({ "data-callout-type": attributes.calloutType }),
      },
      title: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-title") ?? "",
        renderHTML: (attributes) => (attributes.title === "" ? {} : { "data-title": attributes.title }),
      },
      fold: {
        default: null,
        parseHTML: foldOf,
        renderHTML: (attributes) => (attributes.fold === null ? {} : { "data-fold": attributes.fold }),
      },
      // The emoji a Callout held before it had a type; `calloutOf` reads it until a type is chosen.
      icon: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-icon"),
        renderHTML: (attributes) => (attributes.icon === null ? {} : { "data-icon": attributes.icon }),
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
          !isNodeActive(state, "table") && commands.wrapIn(this.name),
    };
  },

  addKeyboardShortcuts() {
    return stepOutKeys(this.name);
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("div");
      dom.dataset.type = "callout";
      const header = document.createElement("div");
      header.className = "callout-header";
      header.contentEditable = "false";
      const typeButton = document.createElement("button");
      typeButton.type = "button";
      typeButton.className = "callout-icon";
      typeButton.setAttribute("aria-haspopup", "menu");
      const title = document.createElement("input");
      title.type = "text";
      title.className = "callout-title";
      title.setAttribute("aria-label", "Callout title");
      const foldButton = document.createElement("button");
      foldButton.type = "button";
      foldButton.className = "callout-fold";
      const content = document.createElement("div");
      content.className = "callout-content";
      const menu = blockMenu("Callout type", dom);
      header.append(typeButton, title, foldButton, menu.element);
      dom.append(header, content);

      let shown = node;
      let icon: { type: CalloutType; view: ReturnType<typeof mount> } | undefined;
      const collapse = createCollapseState();

      const write = (attributes: Record<string, unknown>, collapsing = false) => {
        const pos = getPos();
        if (typeof pos !== "number" || !editor.isEditable) return;
        const { tr } = editor.state;
        for (const [name, value] of Object.entries(attributes)) tr.setNodeAttribute(pos, name, value);
        const relocated = collapsing && relocateSelectionOutside(tr, pos, shown.nodeSize);
        editor.view.dispatch(tr);
        if (relocated) editor.view.focus();
      };

      const draw = () => {
        const callout = calloutOf(shown.attrs);
        const label = calloutTypeLabel(callout.type);
        const editable = editor.isEditable;
        if (!editable) menu.close();
        const collapsed = collapse.sync(editable, callout.fold === "closed");
        dom.dataset.calloutType = callout.type;
        dom.dataset.fold = callout.fold ?? "none";
        dom.dataset.collapsed = String(collapsed);
        typeButton.disabled = !editable;
        typeButton.setAttribute("aria-label", `Callout type: ${label}`);
        if (icon?.type !== callout.type) {
          if (icon !== undefined) void unmount(icon.view);
          const view = mount(Icon, {
            target: typeButton,
            props: { name: "note", icon: calloutTypeIcons[callout.type] },
          });
          icon = { type: callout.type, view };
        }
        title.placeholder = label;
        title.disabled = !editable;
        if (document.activeElement !== title) title.value = callout.title;
        foldButton.hidden = callout.fold === null;
        foldButton.setAttribute("aria-expanded", String(!collapsed));
        foldButton.setAttribute("aria-label", collapsed ? "Expand callout" : "Collapse callout");
      };

      typeButton.addEventListener("mousedown", (event) => event.preventDefault());
      typeButton.addEventListener("click", () => {
        if (!editor.isEditable) return;
        const callout = calloutOf(shown.attrs);
        menu.toggle([
          calloutTypes.map((type) => ({
            label: calloutTypeLabel(type),
            icon: calloutTypeIcons[type],
            checked: type === callout.type,
            pick: () => write({ calloutType: type, icon: null }),
          })),
          foldChoices.map(({ label, fold }) => ({
            label,
            checked: fold === callout.fold,
            pick: () => write({ fold }, fold === "closed"),
          })),
        ]);
      });
      title.addEventListener("input", () => write({ title: title.value }));
      title.addEventListener("keydown", (event) => {
        const pos = getPos();
        if ((event.key !== "Enter" && event.key !== "ArrowDown") || typeof pos !== "number") return;
        event.preventDefault();
        const { state } = editor;
        const closed = calloutOf(shown.attrs).fold === "closed";
        const tr = closed && editor.isEditable ? state.tr.setNodeAttribute(pos, "fold", "open") : state.tr;
        editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1))));
        editor.view.focus();
      });
      title.addEventListener("blur", draw);
      foldButton.addEventListener("mousedown", (event) => event.preventDefault());
      foldButton.addEventListener("click", () => {
        if (collapse.toggleReader()) {
          draw();
        } else {
          const next = calloutOf(shown.attrs).fold === "closed" ? "open" : "closed";
          write({ fold: next }, next === "closed");
        }
      });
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
        destroy: () => {
          editor.off("update", draw);
          menu.close();
          if (icon !== undefined) void unmount(icon.view);
        },
      };
    };
  },
});

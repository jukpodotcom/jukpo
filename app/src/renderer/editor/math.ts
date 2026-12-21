// LaTeX math as Obsidian writes it: `$...$` inside a line and `$$...$$` as a Block of its own. Hides how KaTeX draws it
// as browser-native MathML, with no fonts, stylesheet, inline style, or network, which the strict
// Content-Security-Policy needs, and the source editors a writer changes it in. A Reader sees only the drawn math.
import { InputRule, mergeAttributes, Node, nodeInputRule, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import DOMPurify from "dompurify";
import katex from "katex";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    mathBlock: {
      /** Adds an empty math Block at the cursor. */
      insertMathBlock: () => ReturnType;
    };
  }
}

const inlineName = "mathInline";
const blockName = "mathBlock";

/**
 * Draws `latex` into `target` as MathML, on a line of its own when `display` is "block". LaTeX KaTeX cannot read shows
 * as its source, marked as an error with KaTeX's reason as its tooltip, since KaTeX's error markup has inline style.
 */
function drawMath(target: HTMLElement, latex: string, display: "inline" | "block"): void {
  try {
    const markup = katex.renderToString(latex, {
      output: "mathml",
      displayMode: display === "block",
      throwOnError: true,
      strict: false,
      trust: false,
    });
    // KaTeX can emit inline `style` attributes for commands like `\pmb` and `\fcolorbox`; strip them before DOMPurify
    // parses the markup so Chromium's strict `style-src 'self'` CSP never sees an inline style.
    const unstyled = markup.replace(/ style="[^"]*"/g, "");
    // KaTeX's annotation keeps the LaTeX beside the MathML, for copying and screen readers; MathML never shows it.
    const mathMl = DOMPurify.sanitize(unstyled, {
      USE_PROFILES: { mathMl: true },
      ADD_TAGS: ["semantics", "annotation"],
      FORBID_ATTR: ["style"],
      RETURN_DOM_FRAGMENT: true,
    });
    target.replaceChildren(mathMl ?? latex);
    target.removeAttribute("title");
    target.classList.remove("math-error");
  } catch (error) {
    target.replaceChildren(latex);
    target.title = error instanceof Error ? error.message : "This LaTeX cannot be shown.";
    target.classList.add("math-error");
  }
}

function latexOf(node: ProseMirrorNode): string {
  const latex: unknown = node.attrs.latex;
  return typeof latex === "string" ? latex : "";
}

function trailingBackslashes(text: string): number {
  let count = 0;
  for (let i = text.length - 1; i >= 0 && text.charAt(i) === "\\"; i--) count++;
  return count;
}

const latexAttribute = {
  latex: {
    default: "",
    parseHTML: (element: HTMLElement) => element.getAttribute("data-latex") ?? "",
    renderHTML: (attributes: Record<string, unknown>) => ({ "data-latex": attributes.latex }),
  },
};

function sourceEditor(): HTMLTextAreaElement {
  const source = document.createElement("textarea");
  source.className = "math-source";
  source.rows = 2;
  source.spellcheck = false;
  source.setAttribute("aria-label", "LaTeX");
  return source;
}

// Writes the source being typed into the node, but never for a Reader, whose editor may have closed mid-edit.
function writeLatex(editor: Editor, getPos: () => number | undefined, latex: string): void {
  const pos = getPos();
  if (typeof pos !== "number" || !editor.isEditable) return;
  editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "latex", latex));
}

// Selects the node and gives the editor back its focus, as leaving its source editor with Escape should.
function leave(editor: Editor, getPos: () => number | undefined): void {
  const pos = getPos();
  if (typeof pos !== "number" || !editor.isEditable) return;
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
  editor.view.focus();
}

// Rejects currency amounts that pair with a later `$...$` formula (e.g. "Pay $5 ($x$)", "Pay $5 (total=$x$)") while
// keeping real formulas like "$5 + 3$", "$5 (x + 1)$", "$5 = x$", and "$x'$+$y'$".
function isCurrencyFragment(latex: string): boolean {
  if (!/^\d+(?:[.,]\d+)*[.,;:!?)]*\s/.test(latex)) return false;
  if (/[([{=:,]$/.test(latex) || /[\s([{]["'*_~=]+$/.test(latex)) return true;
  let parens = 0;
  for (const ch of latex) {
    if (ch === "(") parens++;
    else if (ch === ")" && parens > 0) parens--;
  }
  return parens > 0;
}

function insideLiteralMark(state: Editor["state"], from: number, to: number): boolean {
  const $from = state.doc.resolve(from);
  for (const name of ["hiddenComment", "code"]) {
    const type = state.schema.marks[name];
    if (type === undefined) continue;
    if ($from.marks().some((mark) => mark.type === type) || state.doc.rangeHasMark(from, to, type)) return true;
  }
  return false;
}

const MathInline = Node.create({
  name: inlineName,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return latexAttribute;
  },

  parseHTML() {
    return [{ tag: `span[data-type="${inlineName}"]` }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-type": inlineName }), latexOf(node)];
  },

  renderText({ node }) {
    return `$${latexOf(node)}$`;
  },

  addInputRules() {
    return [
      new InputRule({
        // A space never opens or closes it, so a price such as "$5 or $ 6" stays words, `\$` inside math stays literal,
        // and "$$" opens a math Block. Suppressed inside hidden comments, inline code, or escaped opening `\$`.
        find: /(?<!\$)\$((?:\\\$|[^$\n])+)\$$/,
        handler: ({ state, range, match }) => {
          if (insideLiteralMark(state, range.from, range.to)) return null;
          const $from = state.doc.resolve(range.from);
          const prefix = $from.parent.textBetween(0, $from.parentOffset, "\0", "\0");
          if (trailingBackslashes(prefix) % 2 === 1) return null;
          if ((prefix.match(/%%/g) ?? []).length % 2 === 1) return null;
          const latex = match[1] ?? "";
          if (latex === "" || /^\s/.test(latex) || /\s$/.test(latex) || latex.includes("%%")) return null;
          if (isCurrencyFragment(latex)) return null;
          if (trailingBackslashes(latex) % 2 === 1) return null;
          state.tr.replaceWith(range.from, range.to, this.type.create({ latex }));
        },
      }),
    ];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("span");
      dom.dataset.type = inlineName;
      dom.className = "math-inline";
      const shown = document.createElement("span");
      shown.className = "math-shown";
      const popover = document.createElement("span");
      popover.className = "math-popover";
      popover.setAttribute("role", "dialog");
      popover.setAttribute("aria-label", "Math");
      popover.hidden = true;
      const source = sourceEditor();
      const preview = document.createElement("span");
      preview.className = "math-preview";
      popover.append(source, preview);
      dom.append(shown, popover);
      let current = node;

      const draw = () => {
        const latex = latexOf(current);
        drawMath(shown, latex, "inline");
        if (popover.hidden) return;
        drawMath(preview, latex, "inline");
        if (document.activeElement !== source) source.value = latex;
      };

      const pressedOutside = (event: Event) => {
        if (!(event.target instanceof globalThis.Node && dom.contains(event.target))) close();
      };
      const escaped = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        close();
        leave(editor, getPos);
      };
      function close(): void {
        if (popover.hidden) return;
        popover.hidden = true;
        document.removeEventListener("mousedown", pressedOutside);
        document.removeEventListener("keydown", escaped);
      }
      const open = () => {
        if (!popover.hidden || !editor.isEditable) return;
        popover.hidden = false;
        document.addEventListener("mousedown", pressedOutside);
        document.addEventListener("keydown", escaped);
        source.value = latexOf(current);
        draw();
        source.focus();
      };
      // A writer demoted to Reader while the popover is open loses it with their right to edit.
      const followEditable = () => {
        if (!editor.isEditable) close();
      };

      shown.addEventListener("click", open);
      source.addEventListener("input", () => writeLatex(editor, getPos, source.value));
      editor.on("update", followEditable);
      draw();

      return {
        dom,
        stopEvent: (event) => event.target instanceof globalThis.Node && popover.contains(event.target),
        ignoreMutation: () => true,
        update: (updated) => {
          if (updated.type !== node.type) return false;
          current = updated;
          draw();
          return true;
        },
        destroy: () => {
          editor.off("update", followEditable);
          close();
        },
      };
    };
  },
});

const MathBlock = Node.create({
  name: blockName,
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return latexAttribute;
  },

  parseHTML() {
    return [{ tag: `div[data-type="${blockName}"]` }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": blockName }), latexOf(node)];
  },

  renderText({ node }) {
    return `$$\n${latexOf(node)}\n$$`;
  },

  addCommands() {
    return {
      insertMathBlock:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name }),
    };
  },

  addInputRules() {
    const base = nodeInputRule({ find: /^\$\$\s$/, type: this.type });
    return [
      new InputRule({
        find: base.find,
        handler: (props) => {
          if (insideLiteralMark(props.state, props.range.from, props.range.to)) return null;
          return base.handler(props);
        },
      }),
    ];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("div");
      dom.dataset.type = blockName;
      dom.className = "math-block";
      const shown = document.createElement("div");
      shown.className = "math-shown";
      const editing = document.createElement("div");
      editing.className = "math-editing";
      editing.hidden = true;
      const source = sourceEditor();
      source.rows = 3;
      const preview = document.createElement("div");
      preview.className = "math-preview";
      editing.append(source, preview);
      dom.append(shown, editing);
      let current = node;

      const draw = () => {
        const latex = latexOf(current);
        if (latex === "") {
          shown.replaceChildren("Add equation…");
          shown.classList.add("math-empty");
        } else {
          shown.classList.remove("math-empty");
          drawMath(shown, latex, "block");
        }
        if (editing.hidden) return;
        drawMath(preview, latex, "block");
        if (document.activeElement !== source) source.value = latex;
      };

      const close = () => {
        if (editing.hidden) return;
        editing.hidden = true;
        shown.hidden = false;
        draw();
      };
      const open = () => {
        if (!editing.hidden || !editor.isEditable) return;
        editing.hidden = false;
        shown.hidden = true;
        source.value = latexOf(current);
        draw();
        source.focus();
      };
      const followEditable = () => {
        if (!editor.isEditable) close();
      };

      shown.addEventListener("click", open);
      source.addEventListener("input", () => writeLatex(editor, getPos, source.value));
      source.addEventListener("blur", close);
      source.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        close();
        leave(editor, getPos);
      });
      editor.on("update", followEditable);
      draw();

      return {
        dom,
        stopEvent: (event) => event.target instanceof globalThis.Node && editing.contains(event.target),
        ignoreMutation: () => true,
        update: (updated) => {
          if (updated.type !== node.type) return false;
          current = updated;
          draw();
          return true;
        },
        destroy: () => editor.off("update", followEditable),
      };
    };
  },
});

/** The inline math node and the math Block. */
export const mathNodes = [MathInline, MathBlock];

/**
 * The live preview as CodeMirror decorations: `plan.ts`'s pieces turned into
 * line classes, mark classes, hidden ranges and widgets (bullet, checkbox,
 * KaTeX), kept in one state field so that block widgets (which a view plugin
 * may not provide) are allowed, and recomputed when the text, the selection,
 * the syntax tree or the focus changes.
 *
 * Hides: CodeMirror's decoration API, the widgets' DOM, and that KaTeX and Mermaid
 * are loaded on first use (a formula shows its source until the library arrives,
 * then is drawn), so the editor itself does not carry them. A diagram is drawn by
 * the same function as a lesson's (`content/prose/diagram.ts`: one Mermaid setup, the same
 * refusal, strict configuration and SVG sanitising); it is drawn again when the
 * theme or text size changes, and keeps the old picture until the new one is ready.
 */
import { syntaxTree } from "@codemirror/language";
import { type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { loadKatex, renderMath } from "../../content/katex";
import { plan, type Piece } from "./plan";

class MathWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly display: boolean,
    readonly block: boolean,
  ) {
    super();
  }
  eq(other: MathWidget) {
    return other.tex === this.tex && other.display === this.display && other.block === this.block;
  }
  toDOM(view: EditorView) {
    const el = document.createElement(this.block ? "div" : "span");
    el.className = this.block ? "cm-lp-math cm-lp-math-block" : "cm-lp-math";
    el.textContent = this.tex;
    // A press on a formula puts the cursor at it, which opens its source for editing.
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(el) } });
      view.focus();
    });
    void loadKatex().then((k) => {
      renderMath(k, this.tex, el, this.display);
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** The theme and text size on now, as one string; watched so a drawn diagram follows a change. */
const look = (): string => `${document.documentElement.dataset["theme"]}/${document.documentElement.dataset["text"]}`;

/** A ```mermaid fence drawn in place. Its source is shown, with a quiet word, when it cannot be drawn. */
class DiagramWidget extends WidgetType {
  private watch: MutationObserver | null = null;
  constructor(readonly source: string) {
    super();
  }
  eq(other: DiagramWidget) {
    return other.source === this.source;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "cm-lp-diagram";
    el.setAttribute("data-testid", "note-diagram-loading");
    el.setAttribute("aria-busy", "true");
    // A press on the diagram puts the cursor at it, which opens its source for editing.
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(el) } });
      view.focus();
    });
    let asked = 0;
    const draw = () => {
      const mine = ++asked;
      void import("../../content/prose/diagram")
        .then((d) => d.drawDiagram(this.source))
        .then(
          (svg) => {
            if (mine !== asked) return;
            // Replaced only now that the new picture exists: a redraw never leaves an empty box.
            const figure = document.createElement("div");
            figure.className = "cm-lp-diagram-box";
            figure.setAttribute("role", "img");
            figure.setAttribute("aria-label", `Diagram. ${this.source}`);
            figure.innerHTML = svg;
            el.replaceChildren(figure);
            el.setAttribute("data-testid", "note-diagram");
            el.removeAttribute("aria-busy");
            view.requestMeasure();
          },
          () => {
            if (mine !== asked) return;
            const box = document.createElement("pre");
            box.className = "cm-lp-diagram-box cm-lp-diagram-source";
            box.textContent = this.source;
            const word = document.createElement("div");
            word.className = "cm-lp-diagram-word";
            word.textContent = "This diagram couldn't be drawn.";
            el.replaceChildren(box, word);
            el.setAttribute("data-testid", "note-diagram-failed");
            el.removeAttribute("aria-busy");
            view.requestMeasure();
          },
        );
    };
    draw();
    let shown = look();
    this.watch = new MutationObserver(() => {
      if (look() === shown) return;
      shown = look();
      draw();
    });
    this.watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-text"] });
    return el;
  }
  destroy() {
    this.watch?.disconnect();
    this.watch = null;
  }
  ignoreEvent() {
    return true;
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-lp-bullet";
    el.textContent = "•";
    return el;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-lp-checkbox";
    box.checked = this.checked;
    box.setAttribute("aria-label", this.checked ? "Done" : "Not done");
    // The press toggles the task without moving the cursor into the line (which would show its source).
    box.addEventListener("mousedown", (e) => {
      e.preventDefault();
      toggleTaskAt(view, view.posAtDOM(box));
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

/** Flips `[ ]` and `[x]` at `pos`. */
export function toggleTaskAt(view: EditorView, pos: number): boolean {
  const at = view.state.sliceDoc(pos, pos + 3);
  if (!/^\[[ xX]\]$/.test(at)) return false;
  view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: at[1] === " " ? "x" : " " } });
  return true;
}

export function toDecorations(pieces: readonly Piece[]): DecorationSet {
  const ranges = pieces.map((p) => {
    switch (p.kind) {
      case "line":
        return Decoration.line({ class: p.cls }).range(p.at);
      case "mark":
        return Decoration.mark({ class: p.cls }).range(p.from, p.to);
      case "hide":
        return Decoration.replace({}).range(p.from, p.to);
      case "bullet":
        return Decoration.replace({ widget: new BulletWidget() }).range(p.from, p.to);
      case "checkbox":
        return Decoration.replace({ widget: new CheckboxWidget(p.checked) }).range(p.from, p.to);
      case "math":
        return Decoration.replace({ widget: new MathWidget(p.tex, p.display, p.block), block: p.block }).range(
          p.from,
          p.to,
        );
      case "diagram":
        return Decoration.replace({ widget: new DiagramWidget(p.source), block: true }).range(p.from, p.to);
    }
  });
  return Decoration.set(ranges, true);
}

const focusChanged = StateEffect.define<boolean>();

/**
 * The blocks of maths and diagrams drawn in place: from a state field, as CodeMirror requires, and found without
 * walking the text of the note.
 */
const mathBlocks = StateField.define<{ set: DecorationSet; focused: boolean; tree: unknown }>({
  create: (state) => ({
    set: toDecorations(plan(state, { ranges: state.selection.ranges, focused: false }, { blocks: "only" })),
    focused: false,
    tree: syntaxTree(state),
  }),
  update(value, tr) {
    let focused = value.focused;
    for (const e of tr.effects) if (e.is(focusChanged)) focused = e.value;
    const tree = syntaxTree(tr.state);
    if (!tr.docChanged && !tr.selection && focused === value.focused && tree === value.tree) return value;
    return {
      set: toDecorations(plan(tr.state, { ranges: tr.state.selection.ranges, focused }, { blocks: "only" })),
      focused,
      tree,
    };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.set),
});

/** How much beyond the screen is decorated, in characters, so a short scroll shows no undecorated text. */
const MARGIN = 2000;

/**
 * Everything else of the live preview, for the part of the note that is on screen (and a margin): a long note costs
 * what the window shows.
 */
const preview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.focusChanged ||
        syntaxTree(update.state) !== syntaxTree(update.startState)
      )
        this.decorations = this.build(update.view);
    }
    build(view: EditorView): DecorationSet {
      const { state } = view;
      const where = { ranges: state.selection.ranges, focused: view.hasFocus };
      // One envelope of the visible ranges: separate ranges with margins would overlap and decorate twice.
      const first = view.visibleRanges[0]?.from ?? 0;
      const last = view.visibleRanges[view.visibleRanges.length - 1]?.to ?? state.doc.length;
      return toDecorations(
        plan(state, where, {
          from: Math.max(0, first - MARGIN),
          to: Math.min(state.doc.length, last + MARGIN),
          blocks: "skip",
        }),
      );
    }
  },
  { decorations: (v) => v.decorations },
);

/** The live preview: the plan's pieces as decorations, following the text, selection, syntax tree, scroll and focus. */
export const livePreview: Extension = [
  mathBlocks,
  preview,
  EditorView.focusChangeEffect.of((_state, focusing) => focusChanged.of(focusing)),
];

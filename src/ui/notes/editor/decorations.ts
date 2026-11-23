/**
 * The live preview as CodeMirror decorations: `plan.ts`'s pieces turned into
 * line classes, mark classes, hidden ranges and widgets (bullet, checkbox,
 * KaTeX), kept in one state field so that block widgets (which a view plugin
 * may not provide) are allowed, and recomputed when the text, the selection,
 * the syntax tree or the focus changes.
 *
 * Hides: CodeMirror's decoration API, the widgets' DOM, and that KaTeX is
 * loaded on first use (a formula shows its source until the library arrives,
 * then is drawn), so the editor itself does not carry it.
 */
import { syntaxTree } from "@codemirror/language";
import { type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { plan, type Piece } from "./plan";

type Katex = typeof import("katex").default;
let katex: Promise<Katex> | null = null;
/** KaTeX and its styles, fetched once, on the first formula. */
const loadKatex = (): Promise<Katex> => (katex ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([k]) => k.default));

class MathWidget extends WidgetType {
  constructor(readonly tex: string, readonly display: boolean, readonly block: boolean) {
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
      k.render(this.tex, el, { displayMode: this.display, throwOnError: false, output: "htmlAndMathml" });
    });
    return el;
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
        return Decoration.replace({ widget: new MathWidget(p.tex, p.display, p.block), block: p.block }).range(p.from, p.to);
    }
  });
  return Decoration.set(ranges, true);
}

const focusChanged = StateEffect.define<boolean>();

/** The blocks of maths drawn in place: from a state field, as CodeMirror requires, and found without walking the text of the note. */
const mathBlocks = StateField.define<{ set: DecorationSet; focused: boolean; tree: unknown }>({
  create: (state) => ({ set: toDecorations(plan(state, { ranges: state.selection.ranges, focused: false }, { blocks: "only" })), focused: false, tree: syntaxTree(state) }),
  update(value, tr) {
    let focused = value.focused;
    for (const e of tr.effects) if (e.is(focusChanged)) focused = e.value;
    const tree = syntaxTree(tr.state);
    if (!tr.docChanged && !tr.selection && focused === value.focused && tree === value.tree) return value;
    return { set: toDecorations(plan(tr.state, { ranges: tr.state.selection.ranges, focused }, { blocks: "only" })), focused, tree };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.set),
});

/** How much beyond the screen is decorated, in characters, so a short scroll shows no undecorated text. */
const MARGIN = 2000;

/** Everything else of the live preview, for the part of the note that is on screen (and a margin): a long note costs what the window shows. */
const preview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged || update.focusChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) this.decorations = this.build(update.view);
    }
    build(view: EditorView): DecorationSet {
      const { state } = view;
      const where = { ranges: state.selection.ranges, focused: view.hasFocus };
      // One envelope of the visible ranges: separate ranges with margins would overlap and decorate twice.
      const first = view.visibleRanges[0]?.from ?? 0;
      const last = view.visibleRanges[view.visibleRanges.length - 1]?.to ?? state.doc.length;
      return toDecorations(plan(state, where, { from: Math.max(0, first - MARGIN), to: Math.min(state.doc.length, last + MARGIN), blocks: "skip" }));
    }
  },
  { decorations: (v) => v.decorations },
);

/** The live preview: the plan's pieces as decorations, following the text, selection, syntax tree, scroll and focus. */
export const livePreview: Extension = [mathBlocks, preview, EditorView.focusChangeEffect.of((_state, focusing) => focusChanged.of(focusing))];

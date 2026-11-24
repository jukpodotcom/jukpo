/**
 * The editor's own keys beyond CodeMirror's defaults: bold, italic and inline
 * code around the selection (or an empty pair with the cursor between), and
 * ticking a task on the cursor's line from the keyboard (the checkbox itself is
 * for the mouse).
 */
import { syntaxTree } from "@codemirror/language";
import { EditorSelection, type ChangeSpec } from "@codemirror/state";
import type { KeyBinding } from "@codemirror/view";
import { toggleTaskAt } from "./decorations";
import { mermaidSource } from "./plan";

/** Wraps each selection in `mark`; if it is already wrapped (the marks just outside, or inside), takes them off. */
const wrap = (mark: string): KeyBinding["run"] => (view) => {
  const doc = view.state.doc;
  const spec = view.state.changeByRange((range) => {
    const n = mark.length;
    const before = doc.sliceString(Math.max(0, range.from - n), range.from);
    const after = doc.sliceString(range.to, range.to + n);
    if (before === mark && after === mark) {
      return { changes: [{ from: range.from - n, to: range.from }, { from: range.to, to: range.to + n }] as ChangeSpec, range: EditorSelection.range(range.from - n, range.to - n) };
    }
    return { changes: [{ from: range.from, insert: mark }, { from: range.to, insert: mark }] as ChangeSpec, range: EditorSelection.range(range.from + n, range.to + n) };
  });
  view.dispatch(spec, { scrollIntoView: true, userEvent: "input" });
  return true;
};

/**
 * Up and Down from the line beside a block of maths, or a diagram, go into it. A
 * drawn block has no text for the cursor to land in, so the arrow keys would step
 * over it, and its source could not be reached from the keyboard.
 */
const intoBlock = (direction: 1 | -1): KeyBinding["run"] => (view) => {
  const { state } = view;
  const head = state.selection.main;
  if (!head.empty) return false;
  const line = state.doc.lineAt(head.head);
  const target = direction === 1 ? line.to + 1 : line.from - 1;
  if (target < 0 || target > state.doc.length) return false;
  let block: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(target, direction);
  while (block && !(block.name === "BlockMath" || (block.name === "FencedCode" && mermaidSource(state.doc, block) !== null))) block = block.parent;
  if (!block) return false;
  view.dispatch({ selection: { anchor: direction === 1 ? block.from : block.to }, scrollIntoView: true });
  return true;
};

export const noteKeymap: readonly KeyBinding[] = [
  { key: "ArrowDown", run: intoBlock(1) },
  { key: "ArrowUp", run: intoBlock(-1) },
  { key: "Mod-b", run: wrap("**") },
  { key: "Mod-i", run: wrap("*") },
  { key: "Mod-e", run: wrap("`") },
  {
    key: "Mod-Enter",
    run: (view) => {
      const line = view.state.doc.lineAt(view.state.selection.main.head);
      const m = /^\s*(?:[-*+]|\d+[.)])\s+(\[[ xX]\])/.exec(line.text);
      return m ? toggleTaskAt(view, line.from + line.text.indexOf(m[1]!)) : false;
    },
  },
];

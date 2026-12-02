/**
 * The editor's own keys beyond CodeMirror's defaults: bold, italic and inline
 * code around the selection (or an empty pair with the cursor between), and
 * ticking a task on the cursor's line from the keyboard (the checkbox itself is
 * for the mouse); and a block put in on lines of its own (a quoted passage).
 */
import { syntaxTree } from "@codemirror/language";
import { EditorSelection, type ChangeSpec } from "@codemirror/state";
import type { EditorView, KeyBinding } from "@codemirror/view";
import { toggleTaskAt } from "./decorations";
import { mermaidSource } from "./plan";

/** Wraps each selection in `mark`; if it is already wrapped (the marks just outside, or inside), takes them off. */
const wrap =
  (mark: string): KeyBinding["run"] =>
  (view) => {
    const doc = view.state.doc;
    const spec = view.state.changeByRange((range) => {
      const n = mark.length;
      const before = doc.sliceString(Math.max(0, range.from - n), range.from);
      const after = doc.sliceString(range.to, range.to + n);
      if (before === mark && after === mark) {
        return {
          changes: [
            { from: range.from - n, to: range.from },
            { from: range.to, to: range.to + n },
          ] satisfies ChangeSpec,
          range: EditorSelection.range(range.from - n, range.to - n),
        };
      }
      return {
        changes: [
          { from: range.from, insert: mark },
          { from: range.to, insert: mark },
        ] satisfies ChangeSpec,
        range: EditorSelection.range(range.from + n, range.to + n),
      };
    });
    view.dispatch(spec, { scrollIntoView: true, userEvent: "input" });
    return true;
  };

/**
 * Up and Down from the line beside a block of maths, or a diagram, go into it. A
 * drawn block has no text for the cursor to land in, so the arrow keys would step
 * over it, and its source could not be reached from the keyboard.
 */
const intoBlock =
  (direction: 1 | -1): KeyBinding["run"] =>
  (view) => {
    const { state } = view;
    const head = state.selection.main;
    if (!head.empty) return false;
    const line = state.doc.lineAt(head.head);
    const target = direction === 1 ? line.to + 1 : line.from - 1;
    if (target < 0 || target > state.doc.length) return false;
    let block: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(target, direction);
    while (
      block &&
      !(block.name === "BlockMath" || (block.name === "FencedCode" && mermaidSource(state.doc, block) !== null))
    )
      block = block.parent;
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
      const box = m?.[1];
      return box === undefined ? false : toggleTaskAt(view, line.from + line.text.indexOf(box));
    },
  },
];

/**
 * Puts `block` in on lines of its own, a blank line either side, where the cursor is (`at`, else the end of the note):
 * after the line it is on, so a line is never cut in two. The cursor goes to the line after it, and the change is one
 * undo step.
 */
export function insertBlock(view: EditorView, block: string, at: number | null): void {
  const doc = view.state.doc;
  const line = doc.lineAt(at === null ? doc.length : Math.min(at, doc.length));
  const before =
    line.text.trim() === "" ? (line.number > 1 && doc.line(line.number - 1).text.trim() !== "" ? "\n" : "") : "\n\n";
  const next = line.number < doc.lines ? doc.line(line.number + 1).text : null;
  const after = next === null ? "\n\n" : next.trim() === "" ? "\n" : "\n\n";
  const insert = `${before}${block}${after}`;
  view.dispatch({
    changes: { from: line.to, insert },
    selection: { anchor: line.to + insert.length },
    scrollIntoView: true,
    userEvent: "input",
  });
}

// How the writer leaves or folds a box of lines, such as a Callout or a toggle: Backspace/Enter step out of the box,
// collapsing relocates an enclosed cursor outside it, and Readers keep local fold state without writing to Yjs.
import type { Editor, KeyboardShortcutCommand } from "@tiptap/core";
import { Selection, type Transaction } from "@tiptap/pm/state";

/** The Backspace and Enter shortcuts that step out of the box named `box`. */
export function stepOutKeys(box: string): Record<string, KeyboardShortcutCommand> {
  const lineIn = (editor: Editor) => {
    const { selection } = editor.state;
    const { $from } = selection;
    if (!selection.empty || $from.depth < 2 || $from.node(-1).type.name !== box) return undefined;
    return { $from, index: $from.index(-1), lines: $from.node(-1).childCount };
  };
  return {
    Backspace: ({ editor }) => {
      const line = lineIn(editor);
      if (line === undefined || line.index !== 0 || line.$from.parentOffset !== 0) return false;
      return editor.commands.lift(box);
    },
    Enter: ({ editor }) => {
      const line = lineIn(editor);
      if (line === undefined || line.index !== line.lines - 1) return false;
      const { parent } = line.$from;
      if (parent.type.name !== "paragraph" || parent.content.size > 0) return false;
      return editor.commands.lift(box);
    },
  };
}

/**
 * Moves the selection outside `[pos, pos + nodeSize]` when it sits inside a box that is being collapsed.
 * Returns true when the selection was relocated, so callers can sync DOM focus and avoid a caretless selection.
 */
export function relocateSelectionOutside(tr: Transaction, pos: number, nodeSize: number): boolean {
  const { from, to } = tr.selection;
  const end = pos + nodeSize;
  if (from <= pos || to >= end) return false;
  const after = end <= tr.doc.content.size ? Selection.near(tr.doc.resolve(end), 1) : undefined;
  if (after !== undefined && after.from >= end) {
    tr.setSelection(after);
    return true;
  }
  const before = Selection.near(tr.doc.resolve(pos), -1);
  tr.setSelection(before);
  return true;
}

/** Tracks Reader-local collapsed state for a foldable Block, resetting whenever editability or saved state changes. */
export function createCollapseState(): {
  sync: (editable: boolean, savedCollapsed: boolean) => boolean;
  toggleReader: () => boolean;
} {
  let reader: { saved: boolean; collapsed: boolean } | undefined;
  return {
    sync(editable, savedCollapsed) {
      if (editable || reader?.saved !== savedCollapsed) {
        reader = editable ? undefined : { saved: savedCollapsed, collapsed: savedCollapsed };
      }
      return reader?.collapsed ?? savedCollapsed;
    },
    toggleReader() {
      if (reader === undefined) return false;
      reader.collapsed = !reader.collapsed;
      return true;
    },
  };
}

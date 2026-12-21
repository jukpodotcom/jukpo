// How the writer leaves a box of lines, such as a Callout or a toggle, as they would a list: Backspace at the start of
// its first line, or Enter on its empty last line, lifts that line out of the box.
import type { Editor, KeyboardShortcutCommand } from "@tiptap/core";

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

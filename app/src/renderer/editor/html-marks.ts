// The marks Markdown has no syntax for, which Obsidian writes as inline HTML: keyboard keys `<kbd>`, subscript `<sub>`,
// and superscript `<sup>`. A run is never both subscript and superscript.
import { Mark, mergeAttributes } from "@tiptap/core";

function htmlMark(name: string, tag: string, shortcut?: string, excludes?: string) {
  return Mark.create({
    name,
    excludes,
    // Words typed after a key are not part of it; sub- and superscript run on, as bold does.
    inclusive: name !== "kbd",
    parseHTML: () => [{ tag }],
    renderHTML: ({ HTMLAttributes }) => [tag, mergeAttributes(HTMLAttributes), 0],
    addKeyboardShortcuts() {
      return shortcut === undefined ? {} : { [shortcut]: () => this.editor.commands.toggleMark(this.name) };
    },
  });
}

/** The keyboard-key, subscript, and superscript marks; Mod-, and Mod-. toggle the last two, as in most editors. */
export const htmlMarks = [
  htmlMark("kbd", "kbd"),
  htmlMark("subscript", "sub", "Mod-,", "superscript"),
  htmlMark("superscript", "sup", "Mod-.", "subscript"),
];

// When typing "/" or "[[" opens its menu, and when it is just part of a sentence: the characters open the menu at the
// start of a line or after a space, never inside a code block, and a space straight after them, as in "yes / no",
// leaves them as text.
import type { Editor } from "@tiptap/core";
import { Suggestion, type SuggestionOptions } from "@tiptap/suggestion";

type TypedMenuOptions<Item> = Omit<SuggestionOptions<Item>, "items" | "allowSpaces" | "shouldShow"> & {
  /** The rows for `query`, which may depend on where in `editor` the cursor is. */
  items: (query: string, editor: Editor) => Item[] | Promise<Item[]>;
  /** Synchronous check for multi-word queries when `items` is async. */
  canContinue?: (query: string, editor: Editor) => boolean;
};

/**
 * The menu `char` opens, listing `items` for the words typed after it. They may run on, as in "/heading 2", while they
 * still match something; a word that matches nothing keeps the menu open to say so, until a space follows.
 */
export function typedMenu<Item>({ items, canContinue, ...options }: TypedMenuOptions<Item>) {
  return Suggestion<Item>({
    ...options,
    allowSpaces: true,
    items: ({ query, editor }) => items(query, editor),
    shouldShow: ({ query, editor }) => {
      if (editor.isActive("codeBlock")) return false;
      if (/^\S*$/.test(query)) return true;
      if (!/^\S/.test(query)) return false;
      if (canContinue !== undefined) return canContinue(query, editor);
      const found = items(query, editor);
      return !Array.isArray(found) || found.length > 0;
    },
  });
}

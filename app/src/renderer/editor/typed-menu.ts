// When typing "/" or "@" opens its menu, and when it is just part of a sentence: the character opens the menu at the
// start of a line or after a space, and a space straight after it, as in "yes / no", leaves it as text.
import { Suggestion, type SuggestionOptions } from "@tiptap/suggestion";

type TypedMenuOptions<Item> = Omit<SuggestionOptions<Item>, "items" | "allowSpaces" | "shouldShow"> & {
  items: (query: string) => Item[];
};

/**
 * The menu `char` opens, listing `items` for the words typed after it. They may run on, as in "/heading 2", while they
 * still match something; a word that matches nothing keeps the menu open to say so, until a space follows.
 */
export function typedMenu<Item>({ items, ...options }: TypedMenuOptions<Item>) {
  return Suggestion<Item>({
    ...options,
    allowSpaces: true,
    items: ({ query }) => items(query),
    shouldShow: ({ query }) => /^\S*$/.test(query) || (/^\S/.test(query) && items(query).length > 0),
  });
}

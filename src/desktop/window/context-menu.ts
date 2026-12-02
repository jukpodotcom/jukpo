/**
 * The right-click menu of the window's text: what it offers for a click, as plain data. Electron draws no menu of its
 * own, so without this a selection cannot be copied with the mouse.
 *
 * Callers may rely on: entries are fixed operations (roles, a spell-checker word, the misspelled word, one of the two
 * ways to ask); nothing carries a URL or a command from the page. The app's own menus cancel the browser's
 * contextmenu event, so this menu does not appear over them.
 */

/** The parts of Electron's context-menu `params` this reads. */
export interface ClickParams {
  readonly isEditable: boolean;
  readonly selectionText: string;
  readonly misspelledWord: string;
  readonly dictionarySuggestions: readonly string[];
  readonly editFlags: {
    readonly canCut: boolean;
    readonly canCopy: boolean;
    readonly canPaste: boolean;
    readonly canSelectAll: boolean;
  };
}

export type MenuEntry =
  | { readonly kind: "role"; readonly role: "cut" | "copy" | "paste" | "selectAll"; readonly enabled: boolean }
  | { readonly kind: "suggestion"; readonly word: string }
  | { readonly kind: "addToDictionary"; readonly word: string }
  | { readonly kind: "about"; readonly what: "ask" | "explain" }
  | { readonly kind: "separator" };

export const MAX_SUGGESTIONS = 5;

export function contextMenuFor(p: ClickParams, askable = false): MenuEntry[] {
  const about: MenuEntry[] =
    askable && p.selectionText.trim() !== ""
      ? [{ kind: "about", what: "ask" }, { kind: "about", what: "explain" }, { kind: "separator" }]
      : [];
  if (p.isEditable) {
    const spelling: MenuEntry[] =
      p.misspelledWord === ""
        ? []
        : [
            ...p.dictionarySuggestions
              .slice(0, MAX_SUGGESTIONS)
              .map((word): MenuEntry => ({ kind: "suggestion", word })),
            { kind: "addToDictionary", word: p.misspelledWord },
            { kind: "separator" },
          ];
    return [
      ...spelling,
      ...about,
      { kind: "role", role: "cut", enabled: p.editFlags.canCut },
      { kind: "role", role: "copy", enabled: p.editFlags.canCopy },
      { kind: "role", role: "paste", enabled: p.editFlags.canPaste },
      { kind: "separator" },
      { kind: "role", role: "selectAll", enabled: p.editFlags.canSelectAll },
    ];
  }
  return p.selectionText.trim() !== "" && p.editFlags.canCopy
    ? [...about, { kind: "role", role: "copy", enabled: true }]
    : [];
}

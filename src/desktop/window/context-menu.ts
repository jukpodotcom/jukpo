/**
 * The right-click menu of the window's text: what it offers for a click, as
 * plain data. Electron draws no menu of its own, so without this a selection
 * cannot be copied with the mouse.
 *
 * Hides: which entries a click earns and when each is enabled. Over an
 * editable field: spelling fixes and "Add to dictionary" for a misspelled word,
 * then Cut, Copy, Paste and Select All, each enabled as the field allows. Over
 * selected text that cannot be edited: Copy only. Anywhere else: nothing, so no
 * menu opens.
 *
 * What a caller may rely on: entries are fixed operations (roles, a word from
 * the spell checker, the misspelled word itself); nothing here carries a URL or
 * a command from the page, so there is no "Look up" or "Search". The app's own
 * menus (the sidebar's) cancel the browser's contextmenu event, and Chromium
 * then never reports it, so this menu does not appear over them.
 */

/** The parts of Electron's context-menu `params` this reads. */
export interface ClickParams {
  readonly isEditable: boolean;
  readonly selectionText: string;
  readonly misspelledWord: string;
  readonly dictionarySuggestions: readonly string[];
  readonly editFlags: { readonly canCut: boolean; readonly canCopy: boolean; readonly canPaste: boolean; readonly canSelectAll: boolean };
}

export type MenuEntry =
  | { readonly kind: "role"; readonly role: "cut" | "copy" | "paste" | "selectAll"; readonly enabled: boolean }
  | { readonly kind: "suggestion"; readonly word: string }
  | { readonly kind: "addToDictionary"; readonly word: string }
  | { readonly kind: "separator" };

export const MAX_SUGGESTIONS = 5;

export function contextMenuFor(p: ClickParams): MenuEntry[] {
  if (p.isEditable) {
    const spelling: MenuEntry[] =
      p.misspelledWord === ""
        ? []
        : [
            ...p.dictionarySuggestions.slice(0, MAX_SUGGESTIONS).map((word): MenuEntry => ({ kind: "suggestion", word })),
            { kind: "addToDictionary", word: p.misspelledWord },
            { kind: "separator" },
          ];
    return [
      ...spelling,
      { kind: "role", role: "cut", enabled: p.editFlags.canCut },
      { kind: "role", role: "copy", enabled: p.editFlags.canCopy },
      { kind: "role", role: "paste", enabled: p.editFlags.canPaste },
      { kind: "separator" },
      { kind: "role", role: "selectAll", enabled: p.editFlags.canSelectAll },
    ];
  }
  return p.selectionText.trim() !== "" && p.editFlags.canCopy ? [{ kind: "role", role: "copy", enabled: true }] : [];
}

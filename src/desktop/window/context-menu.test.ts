import { describe, expect, it } from "vitest";
import { contextMenuFor, type ClickParams } from "./context-menu";

const flags = { canCut: true, canCopy: false, canPaste: true, canSelectAll: true };
const click = (over: Partial<ClickParams>): ClickParams => ({
  isEditable: false,
  selectionText: "",
  misspelledWord: "",
  dictionarySuggestions: [],
  editFlags: flags,
  ...over,
});

describe("contextMenuFor", () => {
  it("offers the four editing roles in a field, enabled as the field allows", () => {
    expect(contextMenuFor(click({ isEditable: true }))).toEqual([
      { kind: "role", role: "cut", enabled: true },
      { kind: "role", role: "copy", enabled: false },
      { kind: "role", role: "paste", enabled: true },
      { kind: "separator" },
      { kind: "role", role: "selectAll", enabled: true },
    ]);
  });
  it("puts spelling fixes and Add to dictionary first for a misspelled word", () => {
    const menu = contextMenuFor(
      click({
        isEditable: true,
        misspelledWord: "teh",
        dictionarySuggestions: ["the", "ten", "tee", "tech", "tea", "tem"],
      }),
    );
    expect(menu.slice(0, 7)).toEqual([
      { kind: "suggestion", word: "the" },
      { kind: "suggestion", word: "ten" },
      { kind: "suggestion", word: "tee" },
      { kind: "suggestion", word: "tech" },
      { kind: "suggestion", word: "tea" },
      { kind: "addToDictionary", word: "teh" },
      { kind: "separator" },
    ]);
    expect(menu).toHaveLength(7 + 5);
  });
  it("offers Copy only over selected text that cannot be edited", () => {
    expect(contextMenuFor(click({ selectionText: "some words", editFlags: { ...flags, canCopy: true } }))).toEqual([
      { kind: "role", role: "copy", enabled: true },
    ]);
  });
  it(
    "puts Ask about this and Explain this simpler above Copy over a selection " + "the page says may be asked about",
    () => {
      const copy = { ...flags, canCopy: true };
      expect(contextMenuFor(click({ selectionText: "some words", editFlags: copy }), true)).toEqual([
        { kind: "about", what: "ask" },
        { kind: "about", what: "explain" },
        { kind: "separator" },
        { kind: "role", role: "copy", enabled: true },
      ]);
      // Not askable (a question being answered, a page with no tutor): Copy only.
      expect(contextMenuFor(click({ selectionText: "some words", editFlags: copy }), false)).toEqual([
        { kind: "role", role: "copy", enabled: true },
      ]);
      // Nothing selected: nothing to ask about, even if the page said it may.
      expect(contextMenuFor(click({ selectionText: " ", editFlags: copy }), true)).toEqual([]);
    },
  );
  it("in a field, puts them after the spelling fixes and above Cut", () => {
    const menu = contextMenuFor(
      click({ isEditable: true, selectionText: "teh words", misspelledWord: "teh", dictionarySuggestions: ["the"] }),
      true,
    );
    expect(menu.slice(0, 6)).toEqual([
      { kind: "suggestion", word: "the" },
      { kind: "addToDictionary", word: "teh" },
      { kind: "separator" },
      { kind: "about", what: "ask" },
      { kind: "about", what: "explain" },
      { kind: "separator" },
    ]);
    expect(menu[6]).toEqual({ kind: "role", role: "cut", enabled: true });
  });
  it("offers nothing elsewhere, and never a lookup or search", () => {
    expect(contextMenuFor(click({}))).toEqual([]);
    expect(contextMenuFor(click({ selectionText: "  ", editFlags: { ...flags, canCopy: true } }))).toEqual([]);
    const all = JSON.stringify(contextMenuFor(click({ isEditable: true, selectionText: "x", misspelledWord: "x" })));
    expect(all).not.toMatch(/look ?up|search/i);
  });
});

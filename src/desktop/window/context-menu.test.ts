import { describe, expect, it } from "vitest";
import { contextMenuFor, type ClickParams } from "./context-menu";

const flags = { canCut: true, canCopy: false, canPaste: true, canSelectAll: true };
const click = (over: Partial<ClickParams>): ClickParams => ({ isEditable: false, selectionText: "", misspelledWord: "", dictionarySuggestions: [], editFlags: flags, ...over });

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
    const menu = contextMenuFor(click({ isEditable: true, misspelledWord: "teh", dictionarySuggestions: ["the", "ten", "tee", "tech", "tea", "tem"] }));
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
    expect(contextMenuFor(click({ selectionText: "some words", editFlags: { ...flags, canCopy: true } }))).toEqual([{ kind: "role", role: "copy", enabled: true }]);
  });
  it("offers nothing elsewhere, and never a lookup or search", () => {
    expect(contextMenuFor(click({}))).toEqual([]);
    expect(contextMenuFor(click({ selectionText: "  " , editFlags: { ...flags, canCopy: true } }))).toEqual([]);
    const all = JSON.stringify(contextMenuFor(click({ isEditable: true, selectionText: "x", misspelledWord: "x" })));
    expect(all).not.toMatch(/look ?up|search/i);
  });
});

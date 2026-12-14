// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { findAgain, findIn, foundIn, showFound } from "./find-in-note";
import { noteEditor, noteSummary } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

describe("findIn", () => {
  it("finds every match in order, ignoring case", () => {
    expect(findIn("Flour, then more FLOUR and flouring", "flour")).toEqual([
      { from: 0, to: 5 },
      { from: 17, to: 22 },
      { from: 27, to: 32 },
    ]);
  });

  it("never lets matches overlap", () => {
    expect(findIn("aaaa", "aa")).toEqual([
      { from: 0, to: 2 },
      { from: 2, to: 4 },
    ]);
  });

  it("takes the words literally, punctuation included", () => {
    expect(findIn("cost (approx.) $5.00 or 5x00", "$5.00")).toEqual([{ from: 15, to: 20 }]);
    expect(findIn("a+b and ab", "a+b")).toEqual([{ from: 0, to: 3 }]);
  });

  it("keeps offsets right past letters whose case changes their length", () => {
    expect(findIn("İstanbul ist", "ist")).toEqual([{ from: 9, to: 12 }]);
    expect(findIn("Ünïcode ÜNÏ", "ünï")).toEqual([
      { from: 0, to: 3 },
      { from: 8, to: 11 },
    ]);
  });

  it("finds nothing for no words", () => {
    expect(findIn("anything", "")).toEqual([]);
  });
});

describe("finding in a Note", () => {
  it("finds a Note link by the title it shows, in order with the text around it", () => {
    const { editor } = noteEditor(
      [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Lisbon first, then " },
            { type: "noteMention", attrs: { note: "trip" } },
            { type: "text", text: " and lisbon again" },
          ],
        },
      ],
      [noteSummary("trip", "Trip to Lisbon")],
    );
    showFound(editor.view, "lisbon", 1);
    expect(foundIn(editor.state)).toEqual([
      { from: 1, to: 7 },
      { from: 20, to: 21 },
      { from: 26, to: 32 },
    ]);
    const link = editor.view.dom.querySelector('[data-type="note-mention"]');
    expect(link?.classList.contains("current")).toBe(true);
  });

  it("skips a Note link whose title does not hold the words", () => {
    const { editor } = noteEditor(
      [{ type: "paragraph", content: [{ type: "noteMention", attrs: { note: "trip" } }] }],
      [noteSummary("trip", "Packing list")],
    );
    showFound(editor.view, "lisbon", 0);
    expect(foundIn(editor.state)).toEqual([]);
  });

  it("finds a linked Note by its new title once it is renamed, though the open Note is unchanged", () => {
    const notes = [noteSummary("trip", "Packing list")];
    const { editor } = noteEditor(
      [{ type: "paragraph", content: [{ type: "noteMention", attrs: { note: "trip" } }] }],
      notes,
    );
    showFound(editor.view, "lisbon", 0);
    expect(foundIn(editor.state)).toEqual([]);

    notes[0] = noteSummary("trip", "Trip to Lisbon");
    findAgain(editor.view);
    expect(foundIn(editor.state)).toEqual([{ from: 1, to: 2 }]);

    notes[0] = noteSummary("trip", "Trip to Porto");
    findAgain(editor.view);
    expect(foundIn(editor.state)).toEqual([]);
  });
});

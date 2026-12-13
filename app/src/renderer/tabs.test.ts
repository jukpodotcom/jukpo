import { describe, expect, it } from "vitest";
import {
  activeNoteId,
  addEmptyTab,
  closeOtherTabs,
  closeTab,
  emptyTabs,
  moveTab,
  openModeForEvent,
  openTab,
  pruneMissingNotes,
  selectTab,
} from "./tabs";

describe("tabs", () => {
  it("opens notes in the active tab, focuses existing tabs, and appends in new-tab mode", () => {
    let strip = emptyTabs();
    expect(activeNoteId(strip)).toBeUndefined();

    strip = openTab(strip, "n1");
    expect(strip).toEqual({ notes: ["n1"], active: 0 });
    expect(activeNoteId(strip)).toBe("n1");

    strip = openTab(strip, "n2", "new-tab");
    expect(strip).toEqual({ notes: ["n1", "n2"], active: 1 });

    // Focusing an already open note switches to its tab instead of duplicating.
    strip = openTab(strip, "n1", "current");
    expect(strip).toEqual({ notes: ["n1", "n2"], active: 0 });

    // Replacing active tab with an unopened note.
    strip = openTab(strip, "n3", "current");
    expect(strip).toEqual({ notes: ["n3", "n2"], active: 0 });
  });

  it("adds, selects, closes, and closes other tabs while always keeping one slot", () => {
    let strip = openTab(emptyTabs(), "n1");
    strip = openTab(strip, "n2", "new-tab");
    strip = addEmptyTab(strip);
    expect(strip).toEqual({ notes: ["n1", "n2", null], active: 2 });

    strip = selectTab(strip, 1);
    expect(strip.active).toBe(1);

    // Closing a tab before active shifts active left.
    strip = closeTab(strip, 0);
    expect(strip).toEqual({ notes: ["n2", null], active: 0 });

    strip = closeOtherTabs(strip, 0);
    expect(strip).toEqual({ notes: ["n2"], active: 0 });

    // Closing the final tab resets to an empty tab slot.
    strip = closeTab(strip, 0);
    expect(strip).toEqual({ notes: [null], active: 0 });
  });

  it("reorders tabs by gap index and tracks the active tab", () => {
    const strip = { notes: ["n1", "n2", "n3"], active: 1 };
    expect(moveTab(strip, 0, 3)).toEqual({ notes: ["n2", "n3", "n1"], active: 0 });
    expect(moveTab(strip, 1, 0)).toEqual({ notes: ["n2", "n1", "n3"], active: 0 });
    expect(moveTab(strip, 2, 1)).toEqual({ notes: ["n1", "n3", "n2"], active: 2 });
    // No-op moves return the same reference.
    expect(moveTab(strip, 1, 1)).toBe(strip);
    expect(moveTab(strip, 1, 2)).toBe(strip);
  });

  it("prunes deleted notes and falls back to an empty tab when all are removed", () => {
    const strip = { notes: ["n1", "n2", "n3"], active: 2 };
    expect(pruneMissingNotes(strip, new Set(["n1", "n3"]))).toEqual({ notes: ["n1", "n3"], active: 1 });
    expect(pruneMissingNotes(strip, new Set())).toEqual({ notes: [null], active: 0 });
    expect(pruneMissingNotes(strip, new Set(["n1", "n2", "n3"]))).toBe(strip);
  });

  it("maps modifier and middle clicks to new-tab mode", () => {
    expect(openModeForEvent({ metaKey: false, ctrlKey: false, button: 0 })).toBe("current");
    expect(openModeForEvent({ metaKey: true, ctrlKey: false, button: 0 })).toBe("new-tab");
    expect(openModeForEvent({ metaKey: false, ctrlKey: true, button: 0 })).toBe("new-tab");
    expect(openModeForEvent({ metaKey: false, ctrlKey: false, button: 1 })).toBe("new-tab");
  });
});

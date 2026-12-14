import { describe, expect, it } from "vitest";
import { canGoBack, canGoForward, emptyHistory, goBack, goForward } from "./nav-history";
import {
  activeHistory,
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
  stepTabHistory,
} from "./tabs";

describe("tabs", () => {
  it("opens notes in the active tab, focuses existing tabs, and appends in new-tab mode", () => {
    let strip = emptyTabs();
    expect(activeNoteId(strip)).toBeUndefined();

    strip = openTab(strip, "n1");
    expect({ notes: strip.notes, active: strip.active }).toEqual({ notes: ["n1"], active: 0 });
    expect(activeNoteId(strip)).toBe("n1");

    strip = openTab(strip, "n2", "new-tab");
    expect({ notes: strip.notes, active: strip.active }).toEqual({ notes: ["n1", "n2"], active: 1 });

    // Focusing an already open note switches to its tab instead of duplicating.
    strip = openTab(strip, "n1", "current");
    expect({ notes: strip.notes, active: strip.active }).toEqual({ notes: ["n1", "n2"], active: 0 });

    // Replacing active tab with an unopened note.
    strip = openTab(strip, "n3", "current");
    expect({ notes: strip.notes, active: strip.active }).toEqual({ notes: ["n3", "n2"], active: 0 });
  });

  it("keeps Back and Forward history independent per tab", () => {
    let strip = openTab(emptyTabs(), "n1");
    strip = openTab(strip, "n2");
    expect(canGoBack(activeHistory(strip))).toBe(true);
    expect(canGoForward(activeHistory(strip))).toBe(false);

    // A new blank tab starts with empty history.
    strip = addEmptyTab(strip);
    expect(activeNoteId(strip)).toBeUndefined();
    expect(canGoBack(activeHistory(strip))).toBe(false);
    expect(canGoForward(activeHistory(strip))).toBe(false);
    expect(stepTabHistory(strip, goBack)).toBe(strip);

    // Navigating in tab 2 does not affect tab 1.
    strip = openTab(strip, "n3");
    strip = openTab(strip, "n4");
    expect(activeHistory(strip).entries).toEqual(["n3", "n4"]);

    // Switching back to tab 1 preserves tab 1's own Back/Forward stack.
    strip = selectTab(strip, 0);
    expect(activeNoteId(strip)).toBe("n2");
    expect(activeHistory(strip).entries).toEqual(["n1", "n2"]);
    strip = stepTabHistory(strip, goBack);
    expect(activeNoteId(strip)).toBe("n1");
    expect(canGoForward(activeHistory(strip))).toBe(true);
    strip = stepTabHistory(strip, goForward);
    expect(activeNoteId(strip)).toBe("n2");

    // Moving a tab carries its history with it.
    strip = moveTab(strip, 0, 2);
    expect(strip.active).toBe(1);
    expect(activeHistory(strip).entries).toEqual(["n1", "n2"]);
  });

  it("adds, selects, closes, and closes other tabs while always keeping one slot", () => {
    let strip = openTab(emptyTabs(), "n1");
    strip = openTab(strip, "n2", "new-tab");
    strip = addEmptyTab(strip);
    expect({ notes: strip.notes, active: strip.active }).toEqual({ notes: ["n1", "n2", null], active: 2 });

    strip = selectTab(strip, 1);
    expect(strip.active).toBe(1);

    // Closing a tab before active shifts active left.
    strip = closeTab(strip, 0);
    expect({ notes: strip.notes, active: strip.active }).toEqual({ notes: ["n2", null], active: 0 });

    strip = closeOtherTabs(strip, 0);
    expect({ notes: strip.notes, active: strip.active }).toEqual({ notes: ["n2"], active: 0 });

    // Closing the final tab resets to an empty tab slot.
    strip = closeTab(strip, 0);
    expect(strip).toEqual({ notes: [null], histories: [emptyHistory()], active: 0 });
  });

  it("reorders tabs by gap index and tracks the active tab", () => {
    let strip = openTab(emptyTabs(), "n1");
    strip = openTab(strip, "n2", "new-tab");
    strip = openTab(strip, "n3", "new-tab");
    strip = selectTab(strip, 1);
    expect({ notes: moveTab(strip, 0, 3).notes, active: moveTab(strip, 0, 3).active }).toEqual({
      notes: ["n2", "n3", "n1"],
      active: 0,
    });
    expect({ notes: moveTab(strip, 1, 0).notes, active: moveTab(strip, 1, 0).active }).toEqual({
      notes: ["n2", "n1", "n3"],
      active: 0,
    });
    expect({ notes: moveTab(strip, 2, 1).notes, active: moveTab(strip, 2, 1).active }).toEqual({
      notes: ["n1", "n3", "n2"],
      active: 2,
    });
    // No-op moves return the same reference.
    expect(moveTab(strip, 1, 1)).toBe(strip);
    expect(moveTab(strip, 1, 2)).toBe(strip);
  });

  it("prunes deleted notes from tabs and their histories, falling back to an empty tab when all are removed", () => {
    let strip = openTab(emptyTabs(), "n1");
    strip = openTab(strip, "n2");
    strip = openTab(strip, "n3");
    strip = openTab(strip, "n4", "new-tab");
    const pruned = pruneMissingNotes(strip, new Set(["n1", "n3", "n4"]));
    expect({ notes: pruned.notes, active: pruned.active }).toEqual({ notes: ["n3", "n4"], active: 1 });
    expect(pruned.histories[0]?.entries).toEqual(["n1", "n3"]);

    expect(pruneMissingNotes(strip, new Set())).toEqual(emptyTabs());
    expect(pruneMissingNotes(strip, new Set(["n1", "n2", "n3", "n4"]))).toBe(strip);
  });

  it("maps modifier and middle clicks to new-tab mode", () => {
    expect(openModeForEvent({ metaKey: false, ctrlKey: false, button: 0 })).toBe("current");
    expect(openModeForEvent({ metaKey: true, ctrlKey: false, button: 0 })).toBe("new-tab");
    expect(openModeForEvent({ metaKey: false, ctrlKey: true, button: 0 })).toBe("new-tab");
    expect(openModeForEvent({ metaKey: false, ctrlKey: false, button: 1 })).toBe("new-tab");
  });
});

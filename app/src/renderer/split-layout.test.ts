import { describe, expect, it } from "vitest";
import {
  activeStrip,
  addTabInPane,
  clampSplitRatio,
  closeOtherTabsInPane,
  closeTabInPane,
  focusPane,
  isSplit,
  moveTabAcrossPanes,
  openInPane,
  pruneLayoutNotes,
  selectInPane,
  setSplitRatio,
  singlePaneLayout,
  SPLIT_MAX_RATIO,
  SPLIT_MIN_RATIO,
  splitWithTab,
  stripFor,
  toggleSplit,
} from "./split-layout";
import { activeNoteId, tabNotes } from "./tabs";

describe("split-layout", () => {
  it("toggles split view by opening the active Note side-by-side and merging back without losing tabs", () => {
    let layout = singlePaneLayout();
    layout = openInPane(layout, "n1");
    layout = openInPane(layout, "n2", "new-tab");
    expect(isSplit(layout)).toBe(false);

    layout = toggleSplit(layout);
    expect(isSplit(layout)).toBe(true);
    expect(layout.activePane).toBe("right");
    expect(tabNotes(layout.left)).toEqual(["n1", "n2"]);
    expect(tabNotes(stripFor(layout, "right"))).toEqual(["n2"]);

    layout = openInPane(layout, "n3", "new-tab", "right");
    expect(tabNotes(stripFor(layout, "right"))).toEqual(["n2", "n3"]);

    layout = toggleSplit(layout);
    expect(isSplit(layout)).toBe(false);
    expect(layout.activePane).toBe("left");
    expect(tabNotes(layout.left)).toEqual(["n1", "n2", "n2", "n3"]);
    expect(activeNoteId(layout.left)).toBe("n3");

    // Merging preserves deliberately opened blank tabs too.
    let withBlank = splitWithTab(openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab"), "left", 1, "right");
    withBlank = addTabInPane(withBlank, "right");
    withBlank = toggleSplit(withBlank);
    expect(tabNotes(withBlank.left)).toEqual(["n1", "n2", null]);
    expect(activeNoteId(withBlank.left)).toBeUndefined();
  });

  it("splits with a dragged tab, duplicating if only one tab exists and moving otherwise", () => {
    let one = openInPane(singlePaneLayout(), "n1");
    one = splitWithTab(one, "left", 0, "right");
    expect(isSplit(one)).toBe(true);
    expect(tabNotes(one.left)).toEqual(["n1"]);
    expect(tabNotes(stripFor(one, "right"))).toEqual(["n1"]);
    expect(one.activePane).toBe("right");

    let two = openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab");
    two = splitWithTab(two, "left", 1, "right");
    expect(tabNotes(two.left)).toEqual(["n1"]);
    expect(tabNotes(stripFor(two, "right"))).toEqual(["n2"]);
    expect(two.activePane).toBe("right");
  });

  it("moves tabs across panes and collapses the source pane when its last tab leaves", () => {
    let layout = openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab");
    layout = splitWithTab(layout, "left", 1, "right");
    layout = openInPane(layout, "n3", "new-tab", "right");

    // Move n2 from right back to gap 0 of left.
    layout = moveTabAcrossPanes(layout, "right", 0, "left", 0);
    expect(isSplit(layout)).toBe(true);
    expect(tabNotes(layout.left)).toEqual(["n2", "n1"]);
    expect(tabNotes(stripFor(layout, "right"))).toEqual(["n3"]);
    expect(layout.activePane).toBe("left");

    // Move the last tab (n3) from right to left -> collapses split.
    layout = moveTabAcrossPanes(layout, "right", 0, "left", 2);
    expect(isSplit(layout)).toBe(false);
    expect(tabNotes(layout.left)).toEqual(["n2", "n1", "n3"]);
    expect(activeNoteId(activeStrip(layout))).toBe("n3");
  });

  it("collapses split when closing the last tab of either pane", () => {
    const layout = splitWithTab(openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab"), "left", 1, "right");
    const closedRight = closeTabInPane(layout, "right", 0);
    expect(isSplit(closedRight)).toBe(false);
    expect(tabNotes(closedRight.left)).toEqual(["n1"]);

    const closedLeft = closeTabInPane(layout, "left", 0);
    expect(isSplit(closedLeft)).toBe(false);
    expect(tabNotes(closedLeft.left)).toEqual(["n2"]);
  });

  it("clamps split ratios and enforces activePane invariants", () => {
    const single = singlePaneLayout();
    expect(focusPane(single, "right")).toBe(single);
    expect(clampSplitRatio(0.1)).toBe(SPLIT_MIN_RATIO);
    expect(clampSplitRatio(0.95)).toBe(SPLIT_MAX_RATIO);
    expect(clampSplitRatio(Number.NaN)).toBe(0.5);

    const resized = setSplitRatio(single, 0.625);
    expect(resized.splitRatio).toBe(0.625);
  });

  it("prunes deleted notes across both panes and collapses a pane emptied by deletion", () => {
    let layout = toggleSplit(openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab"));
    layout = addTabInPane(layout, "right");
    layout = selectInPane(layout, "left", 0);
    layout = closeOtherTabsInPane(layout, "left", 0);
    expect(tabNotes(layout.left)).toEqual(["n1"]);

    // Left pane had only n1 (deleted), so split collapses to right's surviving tabs [n2, null].
    const pruned = pruneLayoutNotes(layout, new Set(["n2"]));
    expect(isSplit(pruned)).toBe(false);
    expect(tabNotes(pruned.left)).toEqual(["n2", null]);
  });
});

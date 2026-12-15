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
  it("toggles split view, preserves all tabs on merge, and keeps the active pane's ID", () => {
    let layout = singlePaneLayout();
    const initialLeftId = layout.left.id;
    layout = openInPane(layout, "n1");
    layout = openInPane(layout, "n2", "new-tab");
    expect(isSplit(layout)).toBe(false);

    layout = toggleSplit(layout);
    expect(isSplit(layout)).toBe(true);
    expect(layout.activePane).toBe("right");
    expect(layout.left.id).toBe(initialLeftId);
    const rightId = layout.right?.id;
    expect(rightId).toBeDefined();
    expect(rightId).not.toBe(initialLeftId);
    expect(tabNotes(layout.left.strip)).toEqual(["n1", "n2"]);
    expect(tabNotes(stripFor(layout, "right"))).toEqual(["n2"]);

    layout = openInPane(layout, "n3", "new-tab", "right");
    expect(tabNotes(stripFor(layout, "right"))).toEqual(["n2", "n3"]);

    // Merging with right active keeps rightId as the surviving pane ID.
    const mergedRightActive = toggleSplit(layout);
    expect(isSplit(mergedRightActive)).toBe(false);
    expect(mergedRightActive.left.id).toBe(rightId);
    expect(tabNotes(mergedRightActive.left.strip)).toEqual(["n1", "n2", "n2", "n3"]);
    expect(activeNoteId(mergedRightActive.left.strip)).toBe("n3");

    // Merging with left active keeps leftId as the surviving pane ID.
    const mergedLeftActive = toggleSplit(focusPane(layout, "left"));
    expect(mergedLeftActive.left.id).toBe(initialLeftId);

    // Merging preserves deliberately opened blank tabs too.
    let withBlank = splitWithTab(openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab"), "left", 1, "right");
    withBlank = addTabInPane(withBlank, "right");
    withBlank = toggleSplit(withBlank);
    expect(tabNotes(withBlank.left.strip)).toEqual(["n1", "n2", null]);
    expect(activeNoteId(withBlank.left.strip)).toBeUndefined();
  });

  it("splits with a dragged tab to either side, preserving surviving pane IDs and ignoring no-ops", () => {
    const one = openInPane(singlePaneLayout(), "n1");
    const oneRight = splitWithTab(one, "left", 0, "right");
    expect(isSplit(oneRight)).toBe(true);
    expect(oneRight.left.id).toBe(one.left.id);
    expect(tabNotes(oneRight.left.strip)).toEqual(["n1"]);
    expect(tabNotes(stripFor(oneRight, "right"))).toEqual(["n1"]);
    expect(oneRight.activePane).toBe("right");

    const oneLeft = splitWithTab(one, "left", 0, "left");
    expect(oneLeft.activePane).toBe("left");
    expect(oneLeft.left.id).toBe(one.left.id);

    const two = openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab");
    const twoRight = splitWithTab(two, "left", 1, "right");
    expect(twoRight.left.id).toBe(two.left.id);
    expect(tabNotes(twoRight.left.strip)).toEqual(["n1"]);
    expect(tabNotes(stripFor(twoRight, "right"))).toEqual(["n2"]);

    // Splitting to "left" moves the original pane ID to the right so the remaining tabs keep their editor.
    const twoLeft = splitWithTab(two, "left", 1, "left");
    expect(twoLeft.right?.id).toBe(two.left.id);
    expect(tabNotes(twoLeft.left.strip)).toEqual(["n2"]);
    expect(tabNotes(stripFor(twoLeft, "right"))).toEqual(["n1"]);
    expect(twoLeft.activePane).toBe("left");

    // Same-side split and out-of-range index are no-ops.
    expect(splitWithTab(twoRight, "right", 0, "right")).toBe(twoRight);
    expect(splitWithTab(twoRight, "left", 99, "right")).toBe(twoRight);
  });

  it("moves tabs across panes and collapses with the destination pane ID when the source empties", () => {
    let layout = openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab");
    layout = splitWithTab(layout, "left", 1, "right");
    layout = openInPane(layout, "n3", "new-tab", "right");
    const leftId = layout.left.id;

    // Move n2 from right back to gap 0 of left.
    layout = moveTabAcrossPanes(layout, "right", 0, "left", 0);
    expect(isSplit(layout)).toBe(true);
    expect(tabNotes(layout.left.strip)).toEqual(["n2", "n1"]);
    expect(tabNotes(stripFor(layout, "right"))).toEqual(["n3"]);
    expect(layout.activePane).toBe("left");

    // Move the last tab (n3) from right to left -> collapses split and keeps leftId.
    layout = moveTabAcrossPanes(layout, "right", 0, "left", 2);
    expect(isSplit(layout)).toBe(false);
    expect(layout.left.id).toBe(leftId);
    expect(tabNotes(layout.left.strip)).toEqual(["n2", "n1", "n3"]);
    expect(activeNoteId(activeStrip(layout))).toBe("n3");
  });

  it("collapses split with the surviving pane ID when closing the last tab of either pane", () => {
    const layout = splitWithTab(openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab"), "left", 1, "right");
    const leftId = layout.left.id;
    const rightId = layout.right?.id;

    const closedRight = closeTabInPane(layout, "right", 0);
    expect(isSplit(closedRight)).toBe(false);
    expect(closedRight.left.id).toBe(leftId);
    expect(tabNotes(closedRight.left.strip)).toEqual(["n1"]);

    const closedLeft = closeTabInPane(layout, "left", 0);
    expect(isSplit(closedLeft)).toBe(false);
    expect(closedLeft.left.id).toBe(rightId);
    expect(tabNotes(closedLeft.left.strip)).toEqual(["n2"]);
  });

  it("clamps split ratios and enforces activePane invariants", () => {
    const single = singlePaneLayout();
    expect(focusPane(single, "right")).toBe(single);
    expect(clampSplitRatio(0.1)).toBe(SPLIT_MIN_RATIO);
    expect(clampSplitRatio(0.95)).toBe(SPLIT_MAX_RATIO);
    expect(clampSplitRatio(Number.NaN)).toBe(0.5);

    const resized = setSplitRatio(single, 0.625);
    expect(resized.splitRatio).toBe(0.625);

    // Selecting the already-active tab in the active pane returns the same layout reference.
    expect(selectInPane(single, single.activePane, single.left.strip.active)).toBe(single);
  });

  it("prunes deleted notes across both panes and collapses with the surviving pane ID", () => {
    let layout = toggleSplit(openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab"));
    layout = addTabInPane(layout, "right");
    layout = selectInPane(layout, "left", 0);
    layout = closeOtherTabsInPane(layout, "left", 0);
    const rightId = layout.right?.id;
    expect(tabNotes(layout.left.strip)).toEqual(["n1"]);

    // Left pane had only n1 (deleted), so split collapses to right's surviving tabs and keeps rightId.
    const pruned = pruneLayoutNotes(layout, new Set(["n2"]));
    expect(isSplit(pruned)).toBe(false);
    expect(pruned.left.id).toBe(rightId);
    expect(tabNotes(pruned.left.strip)).toEqual(["n2", null]);
  });
});

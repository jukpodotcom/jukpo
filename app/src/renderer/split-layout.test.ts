import { describe, expect, it } from "vitest";
import {
  activeStrip,
  addTabInPane,
  allPanes,
  clampSplitRatio,
  closeOtherTabsInPane,
  closeTabInPane,
  computeLayoutGeometry,
  dropZoneAt,
  focusPane,
  insertNoteInPane,
  isSplit,
  moveTabAcrossPanes,
  openInPane,
  pruneLayoutNotes,
  selectInPane,
  setSplitRatio,
  singlePaneLayout,
  SPLIT_MAX_RATIO,
  SPLIT_MIN_RATIO,
  splitWithNote,
  splitWithTab,
  stripFor,
  toggleSplit,
} from "./split-layout";
import { activeNoteId, tabNotes } from "./tabs";

describe("split-layout", () => {
  it("toggles split view, preserves all tabs on merge, and keeps the active pane's ID", () => {
    let layout = singlePaneLayout();
    const initialId = layout.activePaneId;
    layout = openInPane(layout, "n1");
    layout = openInPane(layout, "n2", "new-tab");
    expect(isSplit(layout)).toBe(false);

    layout = toggleSplit(layout);
    expect(isSplit(layout)).toBe(true);
    const rightId = layout.activePaneId;
    expect(rightId).not.toBe(initialId);
    expect(tabNotes(stripFor(layout, initialId))).toEqual(["n1", "n2"]);
    expect(tabNotes(stripFor(layout, rightId))).toEqual(["n2"]);

    layout = openInPane(layout, "n3", "new-tab", rightId);
    expect(tabNotes(stripFor(layout, rightId))).toEqual(["n2", "n3"]);

    // Merging deduplicates repeated Pages (so Cmd/Ctrl+\ on then off never duplicates tabs) and keeps active pane ID.
    const mergedRight = toggleSplit(layout);
    expect(isSplit(mergedRight)).toBe(false);
    expect(mergedRight.activePaneId).toBe(rightId);
    expect(tabNotes(activeStrip(mergedRight))).toEqual(["n1", "n2", "n3"]);
    expect(activeNoteId(activeStrip(mergedRight))).toBe("n3");

    // Merging with a duplicate Page active focuses the surviving copy.
    const toggledRoundTrip = toggleSplit(toggleSplit(openInPane(singlePaneLayout(), "n1")));
    expect(tabNotes(activeStrip(toggledRoundTrip))).toEqual(["n1"]);
    expect(activeNoteId(activeStrip(toggledRoundTrip))).toBe("n1");

    // Merging with left active keeps initialId as the surviving pane ID.
    const mergedLeft = toggleSplit(focusPane(layout, initialId));
    expect(mergedLeft.activePaneId).toBe(initialId);

    // Merging preserves deliberately opened blank tabs too.
    let withBlank = openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab");
    withBlank = splitWithTab(withBlank, withBlank.activePaneId, 1, withBlank.activePaneId, "right");
    withBlank = addTabInPane(withBlank, withBlank.activePaneId);
    withBlank = toggleSplit(withBlank);
    expect(tabNotes(activeStrip(withBlank))).toEqual(["n1", "n2", null]);
    expect(activeNoteId(activeStrip(withBlank))).toBeUndefined();
  });

  it("supports recursive 4-way splits (left, right, top, bottom) and preserves surviving pane IDs", () => {
    let layout = openInPane(singlePaneLayout(), "n1");
    const firstId = layout.activePaneId;

    // Split right with a note from sidebar, then split that right pane down and left.
    layout = splitWithNote(layout, "n2", firstId, "right");
    const rightId = layout.activePaneId;
    layout = splitWithNote(layout, "n3", rightId, "bottom");
    const bottomRightId = layout.activePaneId;
    layout = splitWithNote(layout, "n4", firstId, "top");
    const topLeftId = layout.activePaneId;

    const panes = allPanes(layout.root);
    expect(panes.map((p) => p.id)).toEqual([topLeftId, firstId, rightId, bottomRightId]);
    expect(panes.map((p) => tabNotes(p.strip))).toEqual([["n4"], ["n1"], ["n2"], ["n3"]]);

    // Geometry computes exact 4 quadrants and 3 dividers (1 vertical, 2 horizontal).
    const geom = computeLayoutGeometry(layout.root);
    expect(geom.panes).toHaveLength(4);
    expect(geom.dividers).toHaveLength(3);
    expect(geom.dividers.filter((d) => d.direction === "row")).toHaveLength(1);
    expect(geom.dividers.filter((d) => d.direction === "column")).toHaveLength(2);
    expect(geom.panes.find((p) => p.pane.id === topLeftId)?.isTopLeft).toBe(true);
    expect(geom.panes.find((p) => p.pane.id === rightId)?.isTopRight).toBe(true);

    // Closing an inner pane collapses only its parent split and keeps all other pane IDs intact.
    layout = closeTabInPane(layout, bottomRightId, 0);
    expect(allPanes(layout.root).map((p) => p.id)).toEqual([topLeftId, firstId, rightId]);
  });

  it("splits with a dragged tab across panes and collapses the emptied source pane", () => {
    let layout = openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab");
    const leftId = layout.activePaneId;
    layout = splitWithTab(layout, leftId, 1, leftId, "right");
    const rightId = layout.activePaneId;
    expect(tabNotes(stripFor(layout, leftId))).toEqual(["n1"]);
    expect(tabNotes(stripFor(layout, rightId))).toEqual(["n2"]);

    // Drag the sole tab in rightId onto the bottom edge of leftId -> converts row split into column split.
    layout = splitWithTab(layout, rightId, 0, leftId, "bottom");
    const panes = allPanes(layout.root);
    expect(panes).toHaveLength(2);
    expect(panes[0]?.id).toBe(leftId);
    expect(tabNotes(panes[0]?.strip ?? activeStrip(layout))).toEqual(["n1"]);
    expect(tabNotes(panes[1]?.strip ?? activeStrip(layout))).toEqual(["n2"]);
    expect(layout.root.kind === "split" && layout.root.direction).toBe("column");
  });

  it("moves tabs across panes, inserts dropped notes, and collapses emptied panes", () => {
    let layout = openInPane(singlePaneLayout(), "n1");
    const leftId = layout.activePaneId;
    layout = splitWithNote(layout, "n2", leftId, "right");
    const rightId = layout.activePaneId;
    layout = insertNoteInPane(layout, "n3", rightId, 1);
    expect(tabNotes(stripFor(layout, rightId))).toEqual(["n2", "n3"]);

    // Move n2 from right to gap 0 of left.
    layout = moveTabAcrossPanes(layout, rightId, 0, leftId, 0);
    expect(tabNotes(stripFor(layout, leftId))).toEqual(["n2", "n1"]);
    expect(tabNotes(stripFor(layout, rightId))).toEqual(["n3"]);
    expect(layout.activePaneId).toBe(leftId);

    // Move last tab (n3) from right to left -> collapses split and keeps leftId.
    layout = moveTabAcrossPanes(layout, rightId, 0, leftId, 2);
    expect(isSplit(layout)).toBe(false);
    expect(layout.activePaneId).toBe(leftId);
    expect(tabNotes(activeStrip(layout))).toEqual(["n2", "n1", "n3"]);
  });

  it("clamps split ratios, preserves identity on no-ops, and maps 4-way drop zones", () => {
    const single = singlePaneLayout();
    expect(focusPane(single, single.activePaneId)).toBe(single);
    expect(selectInPane(single, single.activePaneId, 0)).toBe(single);
    expect(clampSplitRatio(0.1)).toBe(SPLIT_MIN_RATIO);
    expect(clampSplitRatio(0.95)).toBe(SPLIT_MAX_RATIO);
    expect(clampSplitRatio(Number.NaN)).toBe(0.5);

    const split = toggleSplit(openInPane(single, "n1"));
    const splitId = split.root.kind === "split" ? split.root.id : -1;
    const resized = setSplitRatio(split, splitId, 0.625);
    expect(resized.root.kind === "split" && resized.root.ratio).toBe(0.625);

    const box = { left: 0, top: 0, width: 400, height: 200 };
    expect(dropZoneAt(box, 200, 100)).toBe("center");
    expect(dropZoneAt(box, 20, 100)).toBe("left");
    expect(dropZoneAt(box, 380, 100)).toBe("right");
    expect(dropZoneAt(box, 200, 15)).toBe("top");
    expect(dropZoneAt(box, 200, 185)).toBe("bottom");
  });

  it("prunes deleted notes across nested panes and collapses emptied branches", () => {
    let layout = openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab");
    const leftId = layout.activePaneId;
    layout = toggleSplit(layout);
    const rightId = layout.activePaneId;
    layout = addTabInPane(layout, rightId);
    layout = selectInPane(layout, leftId, 0);
    layout = closeOtherTabsInPane(layout, leftId, 0);

    // Left pane had only n1 (deleted), so split collapses to right's surviving tabs and keeps rightId.
    const pruned = pruneLayoutNotes(layout, new Set(["n2"]));
    expect(isSplit(pruned)).toBe(false);
    expect(pruned.activePaneId).toBe(rightId);
    expect(tabNotes(activeStrip(pruned))).toEqual(["n2", null]);

    // A split pane with a deleted note AND a deliberate blank tab keeps its pane and blank tab.
    let withBlank = openInPane(singlePaneLayout(), "n1");
    withBlank = splitWithNote(withBlank, "n2", withBlank.activePaneId, "right");
    withBlank = addTabInPane(withBlank, withBlank.activePaneId);
    const blankPaneId = withBlank.activePaneId;
    const prunedWithBlank = pruneLayoutNotes(withBlank, new Set(["n1"]));
    expect(isSplit(prunedWithBlank)).toBe(true);
    expect(tabNotes(stripFor(prunedWithBlank, blankPaneId))).toEqual([null]);
  });

  it("enforces SPLIT_MAX_DEPTH so deeply nested splits cannot exceed the persisted depth cap", () => {
    let layout = openInPane(singlePaneLayout(), "n0");
    for (let i = 1; i <= 6; i++) {
      layout = splitWithNote(layout, `n${i}`, layout.activePaneId, i % 2 === 1 ? "right" : "bottom");
    }
    // Depth cap of 3 stops after 3 consecutive splits on the newest pane (4 panes total).
    expect(allPanes(layout.root)).toHaveLength(4);
  });
});

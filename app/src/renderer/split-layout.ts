// Pure two-pane split layout state machine built over TabStrip: enforces single/split invariants and tab transfers.
import { emptyHistory, pushHistory, type NavHistory } from "./nav-history";
import {
  activeHistory,
  activeNoteId,
  addEmptyTab,
  closeOtherTabs,
  closeTab,
  emptyTabs,
  moveTab,
  openTab,
  pruneMissingNotes,
  selectTab,
  stepTabHistory,
  tabNoteId,
  type OpenMode,
  type TabStrip,
} from "./tabs";

export type PaneSide = "left" | "right";

export type SpaceLayout = {
  readonly left: TabStrip;
  readonly right: TabStrip | undefined;
  readonly activePane: PaneSide;
  readonly splitRatio: number;
};

export const SPLIT_MIN_RATIO = 0.25;
export const SPLIT_DEFAULT_RATIO = 0.5;
export const SPLIT_MAX_RATIO = 0.75;

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return SPLIT_DEFAULT_RATIO;
  return Math.max(SPLIT_MIN_RATIO, Math.min(SPLIT_MAX_RATIO, Math.round(ratio * 1000) / 1000));
}

export function singlePaneLayout(left: TabStrip = emptyTabs(), splitRatio = SPLIT_DEFAULT_RATIO): SpaceLayout {
  return { left, right: undefined, activePane: "left", splitRatio: clampSplitRatio(splitRatio) };
}

export function isSplit(layout: SpaceLayout): boolean {
  return layout.right !== undefined;
}

export function stripFor(layout: SpaceLayout, side: PaneSide): TabStrip {
  return side === "right" && layout.right !== undefined ? layout.right : layout.left;
}

export function activeStrip(layout: SpaceLayout): TabStrip {
  return stripFor(layout, layout.activePane);
}

export function focusPane(layout: SpaceLayout, side: PaneSide): SpaceLayout {
  if (side === "right" && layout.right === undefined) return layout;
  if (layout.activePane === side) return layout;
  return { ...layout, activePane: side };
}

export function setSplitRatio(layout: SpaceLayout, ratio: number): SpaceLayout {
  const next = clampSplitRatio(ratio);
  return next === layout.splitRatio ? layout : { ...layout, splitRatio: next };
}

function updatePaneStrip(layout: SpaceLayout, side: PaneSide, updater: (strip: TabStrip) => TabStrip): SpaceLayout {
  if (side === "right") {
    if (layout.right === undefined) return layout;
    const next = updater(layout.right);
    return next === layout.right ? layout : { ...layout, right: next };
  }
  const next = updater(layout.left);
  return next === layout.left ? layout : { ...layout, left: next };
}

/** Toggles split view: splits the active Note into a right pane, or merges both panes back into one. */
export function toggleSplit(layout: SpaceLayout): SpaceLayout {
  if (layout.right === undefined) {
    const currentNoteId = activeNoteId(layout.left);
    const rightStrip: TabStrip =
      currentNoteId === undefined ? emptyTabs() : { tabs: [pushHistory(emptyHistory(), currentNoteId)], active: 0 };
    return { ...layout, right: rightStrip, activePane: "right" };
  }

  // Merge right tabs into left, skipping blanks when left already has tabs and keeping the active tab selected.
  const activeTab = activeHistory(activeStrip(layout));
  const activeId = tabNoteId(activeTab);
  const merged: NavHistory[] = [...layout.left.tabs];
  const seenNotes = new Set<string>();
  for (const tab of merged) {
    const id = tabNoteId(tab);
    if (id !== null) seenNotes.add(id);
  }
  for (const tab of layout.right.tabs) {
    const id = tabNoteId(tab);
    if (id === null) continue;
    if (seenNotes.has(id)) continue;
    seenNotes.add(id);
    merged.push(tab);
  }
  // Remove leading blank tab if merging brought in real Notes.
  const cleaned = merged.length > 1 ? merged.filter((tab) => tabNoteId(tab) !== null) : merged;
  const finalTabs = cleaned.length > 0 ? cleaned : [emptyHistory()];
  const activeIndex =
    activeId !== null
      ? Math.max(
          0,
          finalTabs.findIndex((tab) => tabNoteId(tab) === activeId),
        )
      : Math.min(layout.left.active, finalTabs.length - 1);
  return singlePaneLayout({ tabs: finalTabs, active: activeIndex }, layout.splitRatio);
}

/** Splits by moving a tab to `targetSide` (duplicating if it is the only tab in a single pane). */
export function splitWithTab(
  layout: SpaceLayout,
  fromSide: PaneSide,
  fromIndex: number,
  targetSide: PaneSide,
): SpaceLayout {
  const source = stripFor(layout, fromSide);
  const tab = source.tabs[fromIndex];
  if (tab === undefined) return layout;

  if (layout.right === undefined) {
    if (source.tabs.length === 1) {
      const copy: TabStrip = { tabs: [tab], active: 0 };
      return { left: source, right: copy, activePane: targetSide, splitRatio: layout.splitRatio };
    }
    const remaining = closeTab(source, fromIndex);
    const moved: TabStrip = { tabs: [tab], active: 0 };
    return targetSide === "right"
      ? { left: remaining, right: moved, activePane: "right", splitRatio: layout.splitRatio }
      : { left: moved, right: remaining, activePane: "left", splitRatio: layout.splitRatio };
  }

  if (fromSide === targetSide) return layout;
  const dest = stripFor(layout, targetSide);
  return moveTabAcrossPanes(layout, fromSide, fromIndex, targetSide, dest.tabs.length);
}

/** Moves a tab within one pane or across panes, collapsing the source pane if its last tab leaves. */
export function moveTabAcrossPanes(
  layout: SpaceLayout,
  fromSide: PaneSide,
  fromIndex: number,
  toSide: PaneSide,
  toGap: number,
): SpaceLayout {
  if (fromSide === toSide) {
    return updatePaneStrip(layout, fromSide, (strip) => moveTab(strip, fromIndex, toGap));
  }
  if (layout.right === undefined) return layout;
  const source = stripFor(layout, fromSide);
  const dest = stripFor(layout, toSide);
  const moved = source.tabs[fromIndex];
  if (moved === undefined) return layout;

  const insertAt = Math.max(0, Math.min(toGap, dest.tabs.length));
  const nextDestTabs = [...dest.tabs];
  nextDestTabs.splice(insertAt, 0, moved);
  const nextDest: TabStrip = { tabs: nextDestTabs, active: insertAt };

  if (source.tabs.length <= 1) {
    return singlePaneLayout(nextDest, layout.splitRatio);
  }

  const nextSource = closeTab(source, fromIndex);
  return toSide === "right"
    ? { left: nextSource, right: nextDest, activePane: "right", splitRatio: layout.splitRatio }
    : { left: nextDest, right: nextSource, activePane: "left", splitRatio: layout.splitRatio };
}

export function openInPane(
  layout: SpaceLayout,
  noteId: string,
  mode: OpenMode = "current",
  side: PaneSide = layout.activePane,
): SpaceLayout {
  const target = side === "right" && layout.right === undefined ? "left" : side;
  return { ...updatePaneStrip(layout, target, (strip) => openTab(strip, noteId, mode)), activePane: target };
}

export function selectInPane(layout: SpaceLayout, side: PaneSide, index: number): SpaceLayout {
  const target = side === "right" && layout.right === undefined ? "left" : side;
  return { ...updatePaneStrip(layout, target, (strip) => selectTab(strip, index)), activePane: target };
}

export function addTabInPane(layout: SpaceLayout, side: PaneSide = layout.activePane): SpaceLayout {
  const target = side === "right" && layout.right === undefined ? "left" : side;
  return { ...updatePaneStrip(layout, target, (strip) => addEmptyTab(strip)), activePane: target };
}

export function closeTabInPane(layout: SpaceLayout, side: PaneSide, index: number): SpaceLayout {
  if (layout.right === undefined) {
    return updatePaneStrip(layout, "left", (strip) => closeTab(strip, index));
  }
  const source = stripFor(layout, side);
  if (index < 0 || index >= source.tabs.length) return layout;
  if (source.tabs.length === 1) {
    const surviving = side === "right" ? layout.left : layout.right;
    return singlePaneLayout(surviving, layout.splitRatio);
  }
  return updatePaneStrip(layout, side, (strip) => closeTab(strip, index));
}

export function closeOtherTabsInPane(layout: SpaceLayout, side: PaneSide, keepIndex: number): SpaceLayout {
  const target = side === "right" && layout.right === undefined ? "left" : side;
  return { ...updatePaneStrip(layout, target, (strip) => closeOtherTabs(strip, keepIndex)), activePane: target };
}

export function stepHistoryInPane(
  layout: SpaceLayout,
  side: PaneSide,
  step: (history: NavHistory) => NavHistory,
): SpaceLayout {
  const target = side === "right" && layout.right === undefined ? "left" : side;
  return { ...updatePaneStrip(layout, target, (strip) => stepTabHistory(strip, step)), activePane: target };
}

export function pruneLayoutNotes(layout: SpaceLayout, validNoteIds: ReadonlySet<string>): SpaceLayout {
  const nextLeft = pruneMissingNotes(layout.left, validNoteIds);
  const nextRight = layout.right === undefined ? undefined : pruneMissingNotes(layout.right, validNoteIds);
  if (nextLeft === layout.left && nextRight === layout.right) return layout;
  return { ...layout, left: nextLeft, right: nextRight };
}

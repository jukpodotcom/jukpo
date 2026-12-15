// Pure two-pane split layout state machine built over TabStrip: enforces single/split invariants and tab transfers.
import { emptyHistory, pushHistory, type NavHistory } from "./nav-history";
import {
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
  readonly leftId: number;
  readonly right: TabStrip | undefined;
  readonly rightId: number | undefined;
  readonly activePane: PaneSide;
  readonly splitRatio: number;
};

let nextPaneId = 1;
function mintPaneId(): number {
  return nextPaneId++;
}

export const SPLIT_MIN_RATIO = 0.25;
export const SPLIT_DEFAULT_RATIO = 0.5;
export const SPLIT_MAX_RATIO = 0.75;

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return SPLIT_DEFAULT_RATIO;
  return Math.max(SPLIT_MIN_RATIO, Math.min(SPLIT_MAX_RATIO, Math.round(ratio * 1000) / 1000));
}

export function singlePaneLayout(
  left: TabStrip = emptyTabs(),
  splitRatio = SPLIT_DEFAULT_RATIO,
  leftId: number = mintPaneId(),
): SpaceLayout {
  return {
    left,
    leftId,
    right: undefined,
    rightId: undefined,
    activePane: "left",
    splitRatio: clampSplitRatio(splitRatio),
  };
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
    return { ...layout, right: rightStrip, rightId: mintPaneId(), activePane: "right" };
  }

  // Merge all right tabs onto left without dropping blank or duplicate tabs, preserving the active tab.
  const merged: NavHistory[] = [...layout.left.tabs, ...layout.right.tabs];
  const activeIndex = layout.activePane === "left" ? layout.left.active : layout.left.tabs.length + layout.right.active;
  const survivingId = layout.activePane === "right" && layout.rightId !== undefined ? layout.rightId : layout.leftId;
  return singlePaneLayout({ tabs: merged, active: activeIndex }, layout.splitRatio, survivingId);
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
      return {
        left: source,
        leftId: layout.leftId,
        right: copy,
        rightId: mintPaneId(),
        activePane: targetSide,
        splitRatio: layout.splitRatio,
      };
    }
    const remaining = closeTab(source, fromIndex);
    const moved: TabStrip = { tabs: [tab], active: 0 };
    return targetSide === "right"
      ? {
          left: remaining,
          leftId: layout.leftId,
          right: moved,
          rightId: mintPaneId(),
          activePane: "right",
          splitRatio: layout.splitRatio,
        }
      : {
          left: moved,
          leftId: mintPaneId(),
          right: remaining,
          rightId: layout.leftId,
          activePane: "left",
          splitRatio: layout.splitRatio,
        };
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
    const survivingId = toSide === "right" && layout.rightId !== undefined ? layout.rightId : layout.leftId;
    return singlePaneLayout(nextDest, layout.splitRatio, survivingId);
  }

  const nextSource = closeTab(source, fromIndex);
  return toSide === "right"
    ? {
        left: nextSource,
        leftId: layout.leftId,
        right: nextDest,
        rightId: layout.rightId ?? mintPaneId(),
        activePane: "right",
        splitRatio: layout.splitRatio,
      }
    : {
        left: nextDest,
        leftId: layout.leftId,
        right: nextSource,
        rightId: layout.rightId ?? mintPaneId(),
        activePane: "left",
        splitRatio: layout.splitRatio,
      };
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
    const survivingId = side === "right" ? layout.leftId : (layout.rightId ?? layout.leftId);
    return singlePaneLayout(surviving, layout.splitRatio, survivingId);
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

function pruneSplitPane(strip: TabStrip, validNoteIds: ReadonlySet<string>): TabStrip | undefined {
  const hadLiveNote = strip.tabs.some((tab) => tabNoteId(tab) !== null);
  const pruned = pruneMissingNotes(strip, validNoteIds);
  const emptiedByPrune =
    hadLiveNote && pruned.tabs.length === 1 && tabNoteId(pruned.tabs[0] ?? emptyHistory()) === null;
  return emptiedByPrune ? undefined : pruned;
}

export function pruneLayoutNotes(layout: SpaceLayout, validNoteIds: ReadonlySet<string>): SpaceLayout {
  if (layout.right === undefined) {
    const nextLeft = pruneMissingNotes(layout.left, validNoteIds);
    return nextLeft === layout.left ? layout : { ...layout, left: nextLeft };
  }
  const nextLeft = pruneSplitPane(layout.left, validNoteIds);
  const nextRight = pruneSplitPane(layout.right, validNoteIds);
  if (nextLeft === undefined && nextRight === undefined) {
    return singlePaneLayout(emptyTabs(), layout.splitRatio, layout.leftId);
  }
  if (nextRight === undefined && nextLeft !== undefined) {
    return singlePaneLayout(nextLeft, layout.splitRatio, layout.leftId);
  }
  if (nextLeft === undefined && nextRight !== undefined) {
    return singlePaneLayout(nextRight, layout.splitRatio, layout.rightId ?? layout.leftId);
  }
  if (nextLeft === layout.left && nextRight === layout.right) return layout;
  return { ...layout, left: nextLeft ?? layout.left, right: nextRight };
}

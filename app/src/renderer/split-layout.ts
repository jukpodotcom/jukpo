// Two-pane split layout state machine built over TabStrip: enforces single/split invariants and stable pane IDs.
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

export type PaneState = {
  readonly id: number;
  readonly strip: TabStrip;
};

export type SpaceLayout = {
  readonly left: PaneState;
  readonly right: PaneState | undefined;
  readonly activePane: PaneSide;
  readonly splitRatio: number;
};

export const SPLIT_MIN_RATIO = 0.25;
export const SPLIT_DEFAULT_RATIO = 0.5;
export const SPLIT_MAX_RATIO = 0.75;

let nextPaneId = 1;

export function mintPaneId(): number {
  return nextPaneId++;
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return SPLIT_DEFAULT_RATIO;
  return Math.max(SPLIT_MIN_RATIO, Math.min(SPLIT_MAX_RATIO, Math.round(ratio * 1000) / 1000));
}

export function singlePaneLayout(
  strip: TabStrip = emptyTabs(),
  splitRatio = SPLIT_DEFAULT_RATIO,
  id: number = mintPaneId(),
): SpaceLayout {
  return {
    left: { id, strip },
    right: undefined,
    activePane: "left",
    splitRatio: clampSplitRatio(splitRatio),
  };
}

export function splitPaneLayout(
  leftStrip: TabStrip,
  rightStrip: TabStrip,
  activePane: PaneSide,
  splitRatio = SPLIT_DEFAULT_RATIO,
): SpaceLayout {
  return {
    left: { id: mintPaneId(), strip: leftStrip },
    right: { id: mintPaneId(), strip: rightStrip },
    activePane,
    splitRatio: clampSplitRatio(splitRatio),
  };
}

export function isSplit(layout: SpaceLayout): boolean {
  return layout.right !== undefined;
}

function resolveSide(layout: SpaceLayout, side: PaneSide): PaneSide {
  return side === "right" && layout.right !== undefined ? "right" : "left";
}

export function stripFor(layout: SpaceLayout, side: PaneSide): TabStrip {
  return side === "right" && layout.right !== undefined ? layout.right.strip : layout.left.strip;
}

export function activeStrip(layout: SpaceLayout): TabStrip {
  return stripFor(layout, layout.activePane);
}

export function focusPane(layout: SpaceLayout, side: PaneSide): SpaceLayout {
  const target = resolveSide(layout, side);
  return layout.activePane === target ? layout : { ...layout, activePane: target };
}

export function setSplitRatio(layout: SpaceLayout, ratio: number): SpaceLayout {
  const next = clampSplitRatio(ratio);
  return next === layout.splitRatio ? layout : { ...layout, splitRatio: next };
}

function updatePaneStrip(
  layout: SpaceLayout,
  side: PaneSide,
  updater: (strip: TabStrip) => TabStrip,
  focus = false,
): SpaceLayout {
  const target = resolveSide(layout, side);
  if (target === "right" && layout.right !== undefined) {
    const nextStrip = updater(layout.right.strip);
    if (nextStrip === layout.right.strip && (!focus || layout.activePane === "right")) return layout;
    return {
      ...layout,
      right: nextStrip === layout.right.strip ? layout.right : { id: layout.right.id, strip: nextStrip },
      activePane: focus ? "right" : layout.activePane,
    };
  }
  const nextStrip = updater(layout.left.strip);
  if (nextStrip === layout.left.strip && (!focus || layout.activePane === "left")) return layout;
  return {
    ...layout,
    left: nextStrip === layout.left.strip ? layout.left : { id: layout.left.id, strip: nextStrip },
    activePane: focus ? "left" : layout.activePane,
  };
}

/** Toggles split view: splits the active Note into a right pane, or merges both panes back into one. */
export function toggleSplit(layout: SpaceLayout): SpaceLayout {
  if (layout.right === undefined) {
    const currentNoteId = activeNoteId(layout.left.strip);
    const rightStrip: TabStrip =
      currentNoteId === undefined ? emptyTabs() : { tabs: [pushHistory(emptyHistory(), currentNoteId)], active: 0 };
    return { ...layout, right: { id: mintPaneId(), strip: rightStrip }, activePane: "right" };
  }

  // Merge all right tabs onto left without dropping blank or duplicate tabs, preserving the active tab.
  const merged: NavHistory[] = [...layout.left.strip.tabs, ...layout.right.strip.tabs];
  const activeIndex =
    layout.activePane === "left" ? layout.left.strip.active : layout.left.strip.tabs.length + layout.right.strip.active;
  const survivingId = layout.activePane === "right" ? layout.right.id : layout.left.id;
  return singlePaneLayout({ tabs: merged, active: activeIndex }, layout.splitRatio, survivingId);
}

/** Splits by moving a tab to `targetSide` (duplicating if it is the only tab in a single pane). */
export function splitWithTab(
  layout: SpaceLayout,
  fromSide: PaneSide,
  fromIndex: number,
  targetSide: PaneSide,
): SpaceLayout {
  const sourceSide = resolveSide(layout, fromSide);
  const source = stripFor(layout, sourceSide);
  const tab = source.tabs[fromIndex];
  if (tab === undefined) return layout;

  if (layout.right === undefined) {
    if (source.tabs.length === 1) {
      const copy: TabStrip = { tabs: [tab], active: 0 };
      return {
        left: layout.left,
        right: { id: mintPaneId(), strip: copy },
        activePane: targetSide,
        splitRatio: layout.splitRatio,
      };
    }
    const remaining = closeTab(source, fromIndex);
    const moved: TabStrip = { tabs: [tab], active: 0 };
    return targetSide === "right"
      ? {
          left: { id: layout.left.id, strip: remaining },
          right: { id: mintPaneId(), strip: moved },
          activePane: "right",
          splitRatio: layout.splitRatio,
        }
      : {
          left: { id: mintPaneId(), strip: moved },
          right: { id: layout.left.id, strip: remaining },
          activePane: "left",
          splitRatio: layout.splitRatio,
        };
  }

  if (sourceSide === targetSide) return layout;
  const dest = stripFor(layout, targetSide);
  return moveTabAcrossPanes(layout, sourceSide, fromIndex, targetSide, dest.tabs.length);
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
  const source = fromSide === "right" ? layout.right : layout.left;
  const dest = toSide === "right" ? layout.right : layout.left;
  const moved = source.strip.tabs[fromIndex];
  if (moved === undefined) return layout;

  const insertAt = Math.max(0, Math.min(toGap, dest.strip.tabs.length));
  const nextDestTabs = [...dest.strip.tabs];
  nextDestTabs.splice(insertAt, 0, moved);
  const nextDest: PaneState = { id: dest.id, strip: { tabs: nextDestTabs, active: insertAt } };

  if (source.strip.tabs.length <= 1) {
    return singlePaneLayout(nextDest.strip, layout.splitRatio, nextDest.id);
  }

  const nextSource: PaneState = { id: source.id, strip: closeTab(source.strip, fromIndex) };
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
  return updatePaneStrip(layout, side, (strip) => openTab(strip, noteId, mode), true);
}

export function selectInPane(layout: SpaceLayout, side: PaneSide, index: number): SpaceLayout {
  return updatePaneStrip(layout, side, (strip) => selectTab(strip, index), true);
}

export function addTabInPane(layout: SpaceLayout, side: PaneSide = layout.activePane): SpaceLayout {
  return updatePaneStrip(layout, side, (strip) => addEmptyTab(strip), true);
}

export function closeTabInPane(layout: SpaceLayout, side: PaneSide, index: number): SpaceLayout {
  if (layout.right === undefined) {
    return updatePaneStrip(layout, "left", (strip) => closeTab(strip, index));
  }
  const source = side === "right" ? layout.right : layout.left;
  if (index < 0 || index >= source.strip.tabs.length) return layout;
  if (source.strip.tabs.length === 1) {
    const surviving = side === "right" ? layout.left : layout.right;
    return singlePaneLayout(surviving.strip, layout.splitRatio, surviving.id);
  }
  return updatePaneStrip(layout, side, (strip) => closeTab(strip, index));
}

export function closeOtherTabsInPane(layout: SpaceLayout, side: PaneSide, keepIndex: number): SpaceLayout {
  return updatePaneStrip(layout, side, (strip) => closeOtherTabs(strip, keepIndex), true);
}

export function stepHistoryInPane(
  layout: SpaceLayout,
  side: PaneSide,
  step: (history: NavHistory) => NavHistory,
): SpaceLayout {
  return updatePaneStrip(layout, side, (strip) => stepTabHistory(strip, step), true);
}

function pruneSplitPane(pane: PaneState, validNoteIds: ReadonlySet<string>): PaneState | undefined {
  const hadLiveNote = pane.strip.tabs.some((tab) => tabNoteId(tab) !== null);
  const pruned = pruneMissingNotes(pane.strip, validNoteIds);
  const emptiedByPrune =
    hadLiveNote && pruned.tabs.length === 1 && tabNoteId(pruned.tabs[0] ?? emptyHistory()) === null;
  if (emptiedByPrune) return undefined;
  return pruned === pane.strip ? pane : { id: pane.id, strip: pruned };
}

export function pruneLayoutNotes(layout: SpaceLayout, validNoteIds: ReadonlySet<string>): SpaceLayout {
  if (layout.right === undefined) {
    const nextLeft = pruneMissingNotes(layout.left.strip, validNoteIds);
    return nextLeft === layout.left.strip ? layout : { ...layout, left: { id: layout.left.id, strip: nextLeft } };
  }
  const nextLeft = pruneSplitPane(layout.left, validNoteIds);
  const nextRight = pruneSplitPane(layout.right, validNoteIds);
  if (nextLeft === undefined && nextRight === undefined) {
    return singlePaneLayout(emptyTabs(), layout.splitRatio, layout.left.id);
  }
  if (nextRight === undefined && nextLeft !== undefined) {
    return singlePaneLayout(nextLeft.strip, layout.splitRatio, nextLeft.id);
  }
  if (nextLeft === undefined && nextRight !== undefined) {
    return singlePaneLayout(nextRight.strip, layout.splitRatio, nextRight.id);
  }
  if (nextLeft === layout.left && nextRight === layout.right) return layout;
  return { ...layout, left: nextLeft ?? layout.left, right: nextRight };
}

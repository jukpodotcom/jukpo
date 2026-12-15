// Recursive binary split-tree state machine and geometry over TabStrip with stable pane IDs.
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

export type SplitDirection = "row" | "column";
export type SplitEdge = "left" | "right" | "top" | "bottom";
export type DropZone = SplitEdge | "center";
export type PaneId = number;
export type SplitId = number;

export type PaneLeaf = {
  readonly kind: "pane";
  readonly id: PaneId;
  readonly strip: TabStrip;
};

export type SplitBranch = {
  readonly kind: "split";
  readonly id: SplitId;
  readonly direction: SplitDirection;
  readonly ratio: number;
  readonly first: LayoutNode;
  readonly second: LayoutNode;
};

export type LayoutNode = PaneLeaf | SplitBranch;

export type SpaceLayout = {
  readonly root: LayoutNode;
  readonly activePaneId: PaneId;
};

export type RectPct = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

export type PaneRect = {
  readonly pane: PaneLeaf;
  readonly rect: RectPct;
  readonly isTopLeft: boolean;
  readonly isTopRight: boolean;
};

export type DividerRect = {
  readonly splitId: SplitId;
  readonly direction: SplitDirection;
  readonly ratio: number;
  readonly rect: RectPct;
  readonly container: RectPct;
  readonly firstPaneId: PaneId;
};

export type LayoutGeometry = {
  readonly panes: readonly PaneRect[];
  readonly dividers: readonly DividerRect[];
};

export const SPLIT_MIN_RATIO = 0.25;
export const SPLIT_DEFAULT_RATIO = 0.5;
export const SPLIT_MAX_RATIO = 0.75;
export const SPLIT_MAX_DEPTH = 3;

let nextNodeId = 1;

function mintId(): number {
  return nextNodeId++;
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return SPLIT_DEFAULT_RATIO;
  return Math.max(SPLIT_MIN_RATIO, Math.min(SPLIT_MAX_RATIO, Math.round(ratio * 1000) / 1000));
}

export function createPaneLeaf(strip: TabStrip = emptyTabs(), id: PaneId = mintId()): PaneLeaf {
  return { kind: "pane", id, strip };
}

export function createSplitBranch(
  direction: SplitDirection,
  first: LayoutNode,
  second: LayoutNode,
  ratio = SPLIT_DEFAULT_RATIO,
  id: SplitId = mintId(),
): SplitBranch {
  return { kind: "split", id, direction, ratio: clampSplitRatio(ratio), first, second };
}

export function singlePaneLayout(strip: TabStrip = emptyTabs(), id: PaneId = mintId()): SpaceLayout {
  const leaf = createPaneLeaf(strip, id);
  return { root: leaf, activePaneId: leaf.id };
}

export function isSplit(layout: SpaceLayout): boolean {
  return layout.root.kind === "split";
}

export function firstPaneId(node: LayoutNode): PaneId {
  let current = node;
  while (current.kind === "split") current = current.first;
  return current.id;
}

export function allPanes(root: LayoutNode): PaneLeaf[] {
  const result: PaneLeaf[] = [];
  function visit(node: LayoutNode): void {
    if (node.kind === "pane") result.push(node);
    else {
      visit(node.first);
      visit(node.second);
    }
  }
  visit(root);
  return result;
}

export function findPane(root: LayoutNode, paneId: PaneId): PaneLeaf | undefined {
  if (root.kind === "pane") return root.id === paneId ? root : undefined;
  return findPane(root.first, paneId) ?? findPane(root.second, paneId);
}

export function pathToPane(root: LayoutNode, paneId: PaneId): (0 | 1)[] | undefined {
  if (root.kind === "pane") return root.id === paneId ? [] : undefined;
  const left = pathToPane(root.first, paneId);
  if (left !== undefined) return [0, ...left];
  const right = pathToPane(root.second, paneId);
  if (right !== undefined) return [1, ...right];
  return undefined;
}

export function paneIdAtPath(root: LayoutNode, path: readonly (0 | 1)[]): PaneId {
  let current = root;
  for (const step of path) {
    if (current.kind === "pane") return current.id;
    current = step === 0 ? current.first : current.second;
  }
  return firstPaneId(current);
}

export function stripFor(layout: SpaceLayout, paneId: PaneId): TabStrip {
  return findPane(layout.root, paneId)?.strip ?? activeStrip(layout);
}

export function activeStrip(layout: SpaceLayout): TabStrip {
  return findPane(layout.root, layout.activePaneId)?.strip ?? allPanes(layout.root)[0]?.strip ?? emptyTabs();
}

export function focusPane(layout: SpaceLayout, paneId: PaneId): SpaceLayout {
  if (layout.activePaneId === paneId) return layout;
  if (findPane(layout.root, paneId) === undefined) return layout;
  return { ...layout, activePaneId: paneId };
}

function mapNode(node: LayoutNode, fn: (current: LayoutNode) => LayoutNode): LayoutNode {
  const mapped = fn(node);
  if (mapped !== node) return mapped;
  if (node.kind === "pane") return node;
  const first = mapNode(node.first, fn);
  const second = mapNode(node.second, fn);
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

export function setSplitRatio(layout: SpaceLayout, splitId: SplitId, ratio: number): SpaceLayout {
  const nextRatio = clampSplitRatio(ratio);
  const nextRoot = mapNode(layout.root, (node) => {
    if (node.kind === "split" && node.id === splitId) {
      return node.ratio === nextRatio ? node : { ...node, ratio: nextRatio };
    }
    return node;
  });
  return nextRoot === layout.root ? layout : { ...layout, root: nextRoot };
}

function updatePaneStrip(layout: SpaceLayout, paneId: PaneId, updater: (strip: TabStrip) => TabStrip): SpaceLayout {
  const nextRoot = mapNode(layout.root, (node) => {
    if (node.kind === "pane" && node.id === paneId) {
      const nextStrip = updater(node.strip);
      return nextStrip === node.strip ? node : { ...node, strip: nextStrip };
    }
    return node;
  });
  return nextRoot === layout.root ? layout : { ...layout, root: nextRoot };
}

function removePaneNode(
  node: LayoutNode,
  paneId: PaneId,
): { readonly node: LayoutNode | undefined; readonly fallbackId: PaneId | undefined } {
  if (node.kind === "pane") {
    return node.id === paneId ? { node: undefined, fallbackId: undefined } : { node, fallbackId: undefined };
  }
  if (node.first.kind === "pane" && node.first.id === paneId) {
    return { node: node.second, fallbackId: firstPaneId(node.second) };
  }
  if (node.second.kind === "pane" && node.second.id === paneId) {
    return { node: node.first, fallbackId: firstPaneId(node.first) };
  }
  const left = removePaneNode(node.first, paneId);
  if (left.node !== node.first) {
    if (left.node === undefined) return { node: node.second, fallbackId: firstPaneId(node.second) };
    return { node: { ...node, first: left.node }, fallbackId: left.fallbackId };
  }
  const right = removePaneNode(node.second, paneId);
  if (right.node !== node.second) {
    if (right.node === undefined) return { node: node.first, fallbackId: firstPaneId(node.first) };
    return { node: { ...node, second: right.node }, fallbackId: right.fallbackId };
  }
  return { node, fallbackId: undefined };
}

function collapsePane(layout: SpaceLayout, paneId: PaneId): SpaceLayout {
  const removed = removePaneNode(layout.root, paneId);
  if (removed.node === undefined || removed.node === layout.root) return layout;
  const activePaneId =
    layout.activePaneId === paneId ? (removed.fallbackId ?? firstPaneId(removed.node)) : layout.activePaneId;
  return { root: removed.node, activePaneId };
}

export function canSplitPane(layout: SpaceLayout, paneId: PaneId): boolean {
  const path = pathToPane(layout.root, paneId);
  return path !== undefined && path.length < SPLIT_MAX_DEPTH;
}

/** Splits `targetPaneId` along `edge`, placing a new pane with `newStrip` there and focusing it. */
export function splitPane(layout: SpaceLayout, targetPaneId: PaneId, edge: SplitEdge, newStrip: TabStrip): SpaceLayout {
  if (!canSplitPane(layout, targetPaneId)) return layout;
  const created = createPaneLeaf(newStrip);
  const direction: SplitDirection = edge === "left" || edge === "right" ? "row" : "column";
  const newFirst = edge === "left" || edge === "top";
  const nextRoot = mapNode(layout.root, (node) => {
    if (node.kind === "pane" && node.id === targetPaneId) {
      return createSplitBranch(direction, newFirst ? created : node, newFirst ? node : created);
    }
    return node;
  });
  return { root: nextRoot, activePaneId: created.id };
}

/** Toggles split view: splits a single pane right, or merges all split panes into the active pane. */
export function toggleSplit(layout: SpaceLayout): SpaceLayout {
  if (layout.root.kind === "pane") {
    const currentNoteId = activeNoteId(layout.root.strip);
    const rightStrip: TabStrip =
      currentNoteId === undefined ? emptyTabs() : { tabs: [pushHistory(emptyHistory(), currentNoteId)], active: 0 };
    return splitPane(layout, layout.activePaneId, "right", rightStrip);
  }

  const panes = allPanes(layout.root);
  const merged: NavHistory[] = [];
  const seenNoteIndex = new Map<string, number>();
  let activeIndex = 0;
  for (const pane of panes) {
    for (let i = 0; i < pane.strip.tabs.length; i++) {
      const tab = pane.strip.tabs[i];
      if (tab === undefined) continue;
      const isActiveTab = pane.id === layout.activePaneId && i === pane.strip.active;
      const noteId = tabNoteId(tab);
      if (noteId !== null) {
        const existingIndex = seenNoteIndex.get(noteId);
        if (existingIndex !== undefined) {
          if (isActiveTab) activeIndex = existingIndex;
          continue;
        }
        seenNoteIndex.set(noteId, merged.length);
      }
      if (isActiveTab) activeIndex = merged.length;
      merged.push(tab);
    }
  }
  return singlePaneLayout({ tabs: merged, active: activeIndex }, layout.activePaneId);
}

/** Splits `targetPaneId` on `edge` by moving (or duplicating, if sole tab in same pane) a tab there. */
export function splitWithTab(
  layout: SpaceLayout,
  fromPaneId: PaneId,
  fromIndex: number,
  targetPaneId: PaneId,
  edge: SplitEdge,
): SpaceLayout {
  const source = findPane(layout.root, fromPaneId);
  if (source === undefined || !canSplitPane(layout, targetPaneId)) return layout;
  const moved = source.strip.tabs[fromIndex];
  if (moved === undefined) return layout;

  const newStrip: TabStrip = { tabs: [moved], active: 0 };
  if (fromPaneId === targetPaneId) {
    const base =
      source.strip.tabs.length > 1 ? updatePaneStrip(layout, fromPaneId, (s) => closeTab(s, fromIndex)) : layout;
    return splitPane(base, targetPaneId, edge, newStrip);
  }

  const afterSplit = splitPane(layout, targetPaneId, edge, newStrip);
  if (source.strip.tabs.length <= 1) {
    return collapsePane(afterSplit, fromPaneId);
  }
  return updatePaneStrip(afterSplit, fromPaneId, (strip) => closeTab(strip, fromIndex));
}

/** Splits `targetPaneId` on `edge` with a new tab showing `noteId`. */
export function splitWithNote(layout: SpaceLayout, noteId: string, targetPaneId: PaneId, edge: SplitEdge): SpaceLayout {
  return splitPane(layout, targetPaneId, edge, { tabs: [pushHistory(emptyHistory(), noteId)], active: 0 });
}

/** Inserts a new tab for `noteId` at `toGap` in `targetPaneId` and focuses that pane. */
export function insertNoteInPane(
  layout: SpaceLayout,
  noteId: string,
  targetPaneId: PaneId,
  toGap: number,
): SpaceLayout {
  return focusPane(
    updatePaneStrip(layout, targetPaneId, (strip) => {
      const insertAt = Math.max(0, Math.min(toGap, strip.tabs.length));
      const tabs = [...strip.tabs];
      tabs.splice(insertAt, 0, pushHistory(emptyHistory(), noteId));
      return { tabs, active: insertAt };
    }),
    targetPaneId,
  );
}

/** Moves a tab within one pane or across panes, collapsing the source pane if its last tab leaves. */
export function moveTabAcrossPanes(
  layout: SpaceLayout,
  fromPaneId: PaneId,
  fromIndex: number,
  toPaneId: PaneId,
  toGap: number,
): SpaceLayout {
  if (fromPaneId === toPaneId) {
    return updatePaneStrip(layout, fromPaneId, (strip) => moveTab(strip, fromIndex, toGap));
  }
  const source = findPane(layout.root, fromPaneId);
  const dest = findPane(layout.root, toPaneId);
  if (source === undefined || dest === undefined) return layout;
  const moved = source.strip.tabs[fromIndex];
  if (moved === undefined) return layout;

  const insertAt = Math.max(0, Math.min(toGap, dest.strip.tabs.length));
  const nextDestTabs = [...dest.strip.tabs];
  nextDestTabs.splice(insertAt, 0, moved);
  const withInserted = focusPane(
    updatePaneStrip(layout, toPaneId, () => ({ tabs: nextDestTabs, active: insertAt })),
    toPaneId,
  );

  if (source.strip.tabs.length <= 1) {
    return collapsePane(withInserted, fromPaneId);
  }
  return updatePaneStrip(withInserted, fromPaneId, (strip) => closeTab(strip, fromIndex));
}

export function openInPane(
  layout: SpaceLayout,
  noteId: string,
  mode: OpenMode = "current",
  paneId: PaneId = layout.activePaneId,
): SpaceLayout {
  return focusPane(
    updatePaneStrip(layout, paneId, (strip) => openTab(strip, noteId, mode)),
    paneId,
  );
}

export function selectInPane(layout: SpaceLayout, paneId: PaneId, index: number): SpaceLayout {
  return focusPane(
    updatePaneStrip(layout, paneId, (strip) => selectTab(strip, index)),
    paneId,
  );
}

export function addTabInPane(layout: SpaceLayout, paneId: PaneId = layout.activePaneId): SpaceLayout {
  return focusPane(
    updatePaneStrip(layout, paneId, (strip) => addEmptyTab(strip)),
    paneId,
  );
}

export function closeTabInPane(layout: SpaceLayout, paneId: PaneId, index: number): SpaceLayout {
  const source = findPane(layout.root, paneId);
  if (source === undefined || index < 0 || index >= source.strip.tabs.length) return layout;
  if (isSplit(layout) && source.strip.tabs.length === 1) {
    return collapsePane(layout, paneId);
  }
  return updatePaneStrip(layout, paneId, (strip) => closeTab(strip, index));
}

export function closeOtherTabsInPane(layout: SpaceLayout, paneId: PaneId, keepIndex: number): SpaceLayout {
  return focusPane(
    updatePaneStrip(layout, paneId, (strip) => closeOtherTabs(strip, keepIndex)),
    paneId,
  );
}

export function stepHistoryInPane(
  layout: SpaceLayout,
  paneId: PaneId,
  step: (history: NavHistory) => NavHistory,
): SpaceLayout {
  return focusPane(
    updatePaneStrip(layout, paneId, (strip) => stepTabHistory(strip, step)),
    paneId,
  );
}

function pruneNode(node: LayoutNode, validNoteIds: ReadonlySet<string>): LayoutNode | undefined {
  if (node.kind === "pane") {
    const hadLiveNote = node.strip.tabs.some((tab) => tabNoteId(tab) !== null);
    const hadBlankTab = node.strip.tabs.some((tab) => tabNoteId(tab) === null);
    const pruned = pruneMissingNotes(node.strip, validNoteIds);
    const emptiedByPrune =
      hadLiveNote && !hadBlankTab && pruned.tabs.length === 1 && tabNoteId(pruned.tabs[0] ?? emptyHistory()) === null;
    if (emptiedByPrune) return undefined;
    return pruned === node.strip ? node : { ...node, strip: pruned };
  }
  const first = pruneNode(node.first, validNoteIds);
  const second = pruneNode(node.second, validNoteIds);
  if (first === undefined && second === undefined) return undefined;
  if (first === undefined) return second;
  if (second === undefined) return first;
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

export function pruneLayoutNotes(layout: SpaceLayout, validNoteIds: ReadonlySet<string>): SpaceLayout {
  if (layout.root.kind === "pane") {
    const nextStrip = pruneMissingNotes(layout.root.strip, validNoteIds);
    return nextStrip === layout.root.strip ? layout : { ...layout, root: { ...layout.root, strip: nextStrip } };
  }
  const nextRoot = pruneNode(layout.root, validNoteIds);
  if (nextRoot === undefined) {
    return singlePaneLayout(emptyTabs(), layout.activePaneId);
  }
  if (nextRoot === layout.root) return layout;
  const activePaneId =
    findPane(nextRoot, layout.activePaneId) !== undefined ? layout.activePaneId : firstPaneId(nextRoot);
  return { root: nextRoot, activePaneId };
}

/** Computes flat percentage rectangles for every pane and split divider so panes render in one keyed list. */
export function computeLayoutGeometry(root: LayoutNode): LayoutGeometry {
  const panes: PaneRect[] = [];
  const dividers: DividerRect[] = [];

  function walk(node: LayoutNode, rect: RectPct): void {
    if (node.kind === "pane") {
      panes.push({
        pane: node,
        rect,
        isTopLeft: rect.left < 0.01 && rect.top < 0.01,
        isTopRight: rect.top < 0.01 && rect.left + rect.width > 99.99,
      });
      return;
    }
    if (node.direction === "row") {
      const firstWidth = rect.width * node.ratio;
      const firstRect: RectPct = { left: rect.left, top: rect.top, width: firstWidth, height: rect.height };
      const secondRect: RectPct = {
        left: rect.left + firstWidth,
        top: rect.top,
        width: rect.width - firstWidth,
        height: rect.height,
      };
      dividers.push({
        splitId: node.id,
        direction: "row",
        ratio: node.ratio,
        rect: { left: rect.left + firstWidth, top: rect.top, width: 0, height: rect.height },
        container: rect,
        firstPaneId: firstPaneId(node.first),
      });
      walk(node.first, firstRect);
      walk(node.second, secondRect);
    } else {
      const firstHeight = rect.height * node.ratio;
      const firstRect: RectPct = { left: rect.left, top: rect.top, width: rect.width, height: firstHeight };
      const secondRect: RectPct = {
        left: rect.left,
        top: rect.top + firstHeight,
        width: rect.width,
        height: rect.height - firstHeight,
      };
      dividers.push({
        splitId: node.id,
        direction: "column",
        ratio: node.ratio,
        rect: { left: rect.left, top: rect.top + firstHeight, width: rect.width, height: 0 },
        container: rect,
        firstPaneId: firstPaneId(node.first),
      });
      walk(node.first, firstRect);
      walk(node.second, secondRect);
    }
  }

  walk(root, { left: 0, top: 0, width: 100, height: 100 });
  return { panes, dividers };
}

/** Maps a pointer position inside a pane rect to one of four edge split zones or center. */
export function dropZoneAt(
  rect: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  clientX: number,
  clientY: number,
): DropZone {
  if (rect.width <= 0 || rect.height <= 0) return "center";
  const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
  if (nx >= 0.25 && nx <= 0.75 && ny >= 0.25 && ny <= 0.75) return "center";
  const distances: readonly [SplitEdge, number][] = [
    ["left", nx],
    ["right", 1 - nx],
    ["top", ny],
    ["bottom", 1 - ny],
  ];
  let bestEdge: SplitEdge = "right";
  let bestDist = Number.POSITIVE_INFINITY;
  for (const [edge, dist] of distances) {
    if (dist < bestDist) {
      bestDist = dist;
      bestEdge = edge;
    }
  }
  return bestEdge;
}

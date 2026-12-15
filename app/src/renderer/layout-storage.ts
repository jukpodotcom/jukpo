// Serialization and safe localStorage persistence for Desktop workspace layout (active Space, split tree, folders).
import { emptyHistory, pushHistory } from "./nav-history";
import {
  clampSplitRatio,
  createPaneLeaf,
  createSplitBranch,
  paneIdAtPath,
  pathToPane,
  SPLIT_DEFAULT_RATIO,
  SPLIT_MAX_DEPTH,
  type LayoutNode,
  type SpaceLayout,
  type SplitDirection,
} from "./split-layout";
import { emptyTabs, tabNoteId, type TabStrip } from "./tabs";

const storageKey = "jukpo.workspace-layout.v2";

export type PersistedStrip = {
  readonly tabs: readonly (string | null)[];
  readonly active: number;
};

export type PersistedLayoutNode =
  | { readonly kind: "pane"; readonly strip: PersistedStrip }
  | {
      readonly kind: "split";
      readonly direction: SplitDirection;
      readonly ratio: number;
      readonly first: PersistedLayoutNode;
      readonly second: PersistedLayoutNode;
    };

export type PersistedSpaceLayout = {
  readonly root: PersistedLayoutNode;
  readonly activePath: readonly (0 | 1)[];
};

export type PersistedWorkspaceLayout = {
  readonly activeSpace?: { readonly accountId: string; readonly spaceId: string };
  readonly spaces: Record<string, PersistedSpaceLayout>;
  readonly collapsedFolders: Record<string, readonly string[]>;
};

export function emptyPersistedLayout(): PersistedWorkspaceLayout {
  return { spaces: {}, collapsedFolders: {} };
}

function serializeStrip(strip: TabStrip): PersistedStrip {
  return { tabs: strip.tabs.map(tabNoteId), active: strip.active };
}

function deserializeStrip(raw: PersistedStrip): TabStrip {
  if (raw.tabs.length === 0) return emptyTabs();
  const tabs = raw.tabs.map((id) => (id === null ? emptyHistory() : pushHistory(emptyHistory(), id)));
  const active = Math.max(0, Math.min(raw.active, tabs.length - 1));
  return { tabs, active };
}

function serializeNode(node: LayoutNode): PersistedLayoutNode {
  if (node.kind === "pane") {
    return { kind: "pane", strip: serializeStrip(node.strip) };
  }
  return {
    kind: "split",
    direction: node.direction,
    ratio: node.ratio,
    first: serializeNode(node.first),
    second: serializeNode(node.second),
  };
}

function deserializeNode(raw: PersistedLayoutNode): LayoutNode {
  if (raw.kind === "pane") {
    return createPaneLeaf(deserializeStrip(raw.strip));
  }
  return createSplitBranch(raw.direction, deserializeNode(raw.first), deserializeNode(raw.second), raw.ratio);
}

export function serializeSpaceLayout(layout: SpaceLayout): PersistedSpaceLayout {
  return {
    root: serializeNode(layout.root),
    activePath: pathToPane(layout.root, layout.activePaneId) ?? [],
  };
}

export function deserializeSpaceLayout(raw: PersistedSpaceLayout): SpaceLayout {
  const root = deserializeNode(raw.root);
  return { root, activePaneId: paneIdAtPath(root, raw.activePath) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStrip(value: unknown): PersistedStrip | undefined {
  if (!isRecord(value) || !Array.isArray(value.tabs)) return undefined;
  const tabs: (string | null)[] = [];
  for (const item of value.tabs) {
    if (item === null) tabs.push(null);
    else if (typeof item === "string" && item.length > 0) tabs.push(item);
  }
  if (tabs.length === 0) return { tabs: [null], active: 0 };
  const rawActive = typeof value.active === "number" && Number.isInteger(value.active) ? value.active : 0;
  return { tabs, active: Math.max(0, Math.min(rawActive, tabs.length - 1)) };
}

function collectTabs(value: unknown, out: (string | null)[], limit = 64): void {
  if (out.length >= limit || !isRecord(value)) return;
  if (value.kind === "pane") {
    const strip = parseStrip(value.strip);
    if (strip !== undefined) {
      for (const tab of strip.tabs) {
        if (out.length >= limit) break;
        out.push(tab);
      }
    }
    return;
  }
  if (value.kind === "split") {
    collectTabs(value.first, out, limit);
    collectTabs(value.second, out, limit);
  }
}

function parseLayoutNode(value: unknown, depth: number): PersistedLayoutNode | undefined {
  if (!isRecord(value)) return undefined;
  if (value.kind === "pane") {
    const strip = parseStrip(value.strip);
    return strip === undefined ? undefined : { kind: "pane", strip };
  }
  if (value.kind === "split") {
    if (depth >= SPLIT_MAX_DEPTH) {
      const merged: (string | null)[] = [];
      collectTabs(value, merged);
      return merged.length > 0 ? { kind: "pane", strip: { tabs: merged, active: 0 } } : undefined;
    }
    const direction: SplitDirection | undefined =
      value.direction === "row" || value.direction === "column" ? value.direction : undefined;
    if (direction === undefined) return undefined;
    const first = parseLayoutNode(value.first, depth + 1);
    const second = parseLayoutNode(value.second, depth + 1);
    if (first === undefined || second === undefined) return undefined;
    const ratio = typeof value.ratio === "number" ? clampSplitRatio(value.ratio) : SPLIT_DEFAULT_RATIO;
    return { kind: "split", direction, ratio, first, second };
  }
  return undefined;
}

function parseActivePath(value: unknown): readonly (0 | 1)[] {
  if (!Array.isArray(value)) return [];
  const path: (0 | 1)[] = [];
  for (const step of value) {
    if (step === 0 || step === 1) path.push(step);
    else break;
    if (path.length >= SPLIT_MAX_DEPTH) break;
  }
  return path;
}

function parseSpaceLayout(value: unknown): PersistedSpaceLayout | undefined {
  if (!isRecord(value)) return undefined;
  const root = parseLayoutNode(value.root, 0);
  if (root === undefined) return undefined;
  return { root, activePath: parseActivePath(value.activePath) };
}

/** Parses persisted workspace layout JSON, dropping malformed entries instead of throwing. */
export function parsePersistedLayout(raw: string | null): PersistedWorkspaceLayout {
  if (raw === null || raw.length === 0) return emptyPersistedLayout();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyPersistedLayout();
  }
  if (!isRecord(parsed)) return emptyPersistedLayout();

  let activeSpace: { accountId: string; spaceId: string } | undefined;
  if (
    isRecord(parsed.activeSpace) &&
    typeof parsed.activeSpace.accountId === "string" &&
    parsed.activeSpace.accountId.length > 0 &&
    typeof parsed.activeSpace.spaceId === "string" &&
    parsed.activeSpace.spaceId.length > 0
  ) {
    activeSpace = { accountId: parsed.activeSpace.accountId, spaceId: parsed.activeSpace.spaceId };
  }

  const spaces: Record<string, PersistedSpaceLayout> = {};
  if (isRecord(parsed.spaces)) {
    for (const [spaceId, entry] of Object.entries(parsed.spaces)) {
      if (spaceId.length === 0) continue;
      const layout = parseSpaceLayout(entry);
      if (layout !== undefined) spaces[spaceId] = layout;
    }
  }

  const collapsedFolders: Record<string, readonly string[]> = {};
  if (isRecord(parsed.collapsedFolders)) {
    for (const [spaceId, ids] of Object.entries(parsed.collapsedFolders)) {
      if (spaceId.length === 0 || !Array.isArray(ids)) continue;
      const valid = ids.filter((id): id is string => typeof id === "string" && id.length > 0);
      if (valid.length > 0) collapsedFolders[spaceId] = valid;
    }
  }

  return { ...(activeSpace !== undefined ? { activeSpace } : {}), spaces, collapsedFolders };
}

export function readPersistedLayout(): PersistedWorkspaceLayout {
  try {
    return parsePersistedLayout(window.localStorage.getItem(storageKey));
  } catch {
    return emptyPersistedLayout();
  }
}

export function writePersistedLayout(layout: PersistedWorkspaceLayout): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(layout));
  } catch {
    // Ignore storage access errors (private browsing, quota, or headless tests).
  }
}

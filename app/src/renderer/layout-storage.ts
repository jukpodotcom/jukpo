// Serialization and safe localStorage persistence for Desktop workspace layout (active Space, tabs, split, folders).
import { emptyHistory, pushHistory } from "./nav-history";
import {
  clampSplitRatio,
  singlePaneLayout,
  SPLIT_DEFAULT_RATIO,
  type PaneSide,
  type SpaceLayout,
} from "./split-layout";
import { emptyTabs, tabNoteId, type TabStrip } from "./tabs";

const storageKey = "jukpo.workspace-layout.v1";

export type PersistedStrip = {
  readonly tabs: readonly (string | null)[];
  readonly active: number;
};

export type PersistedSpaceLayout = {
  readonly left: PersistedStrip;
  readonly right?: PersistedStrip;
  readonly activePane: PaneSide;
  readonly splitRatio: number;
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

export function serializeSpaceLayout(layout: SpaceLayout): PersistedSpaceLayout {
  return {
    left: serializeStrip(layout.left),
    ...(layout.right !== undefined ? { right: serializeStrip(layout.right) } : {}),
    activePane: layout.right !== undefined ? layout.activePane : "left",
    splitRatio: clampSplitRatio(layout.splitRatio),
  };
}

export function deserializeSpaceLayout(raw: PersistedSpaceLayout): SpaceLayout {
  const left = deserializeStrip(raw.left);
  const base = singlePaneLayout(left, raw.splitRatio);
  if (raw.right === undefined) return base;
  const right = deserializeStrip(raw.right);
  const rightBase = singlePaneLayout(right, raw.splitRatio);
  const activePane: PaneSide = raw.activePane === "right" ? "right" : "left";
  return { ...base, right, rightId: rightBase.leftId, activePane };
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

function parseSpaceLayout(value: unknown): PersistedSpaceLayout | undefined {
  if (!isRecord(value)) return undefined;
  const left = parseStrip(value.left);
  if (left === undefined) return undefined;
  const right = value.right === undefined ? undefined : parseStrip(value.right);
  const activePane: PaneSide = right !== undefined && value.activePane === "right" ? "right" : "left";
  const splitRatio = typeof value.splitRatio === "number" ? clampSplitRatio(value.splitRatio) : SPLIT_DEFAULT_RATIO;
  return { left, ...(right !== undefined ? { right } : {}), activePane, splitRatio };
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

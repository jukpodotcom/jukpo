// Decomposed Svelte 5 workspace controller grouped into navigation, sidebar, split tabs, folder state, and items.
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import type {
  AccountCatalog,
  Bridge,
  FolderSummary,
  NoteSummary,
  SpaceLook,
  SpaceLookChange,
  SpaceSummary,
  TreeItem,
} from "../bridge";
import type { CatalogStore } from "./catalog.svelte";
import {
  deserializeSpaceLayout,
  readPersistedLayout,
  serializeSpaceLayout,
  writePersistedLayout,
  type PersistedSpaceLayout,
} from "./layout-storage";
import { canGoBack, canGoForward, goBack, goForward } from "./nav-history";
import {
  activeStrip,
  addTabInPane,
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
  splitWithTab,
  stepHistoryInPane,
  stripFor,
  toggleSplit,
  type PaneSide,
  type SpaceLayout,
} from "./split-layout";
import { activeHistory, activeNoteId, type OpenMode, type TabStrip } from "./tabs";

export type ActiveSpace = {
  entry: AccountCatalog;
  space: SpaceSummary;
};

const sidebarWidthKey = "jukpo.sidebar-width.v1";
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_DEFAULT_WIDTH = 250;
export const SIDEBAR_MAX_WIDTH = 420;

function readSidebarWidth(): number {
  try {
    const raw = window.localStorage.getItem(sidebarWidthKey);
    const parsed = raw === null ? Number.NaN : Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) {
      return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, parsed));
    }
  } catch {
    // Ignore storage access errors.
  }
  return SIDEBAR_DEFAULT_WIDTH;
}

export function createWorkspaceController(bridge: Bridge, catalog: CatalogStore) {
  const initialPersisted = readPersistedLayout();

  let selectedSpace = $state<{ accountId: string; spaceId: string } | undefined>(undefined);
  let sidebarOpen = $state(true);
  let sidebarWidth = $state(readSidebarWidth());
  let folders = $state<FolderSummary[]>([]);
  let notes = $state<NoteSummary[]>([]);
  let actionError = $state<string | undefined>(undefined);
  const layoutsBySpace = new SvelteMap<string, SpaceLayout>(
    Object.entries(initialPersisted.spaces).map(([id, raw]) => [id, deserializeSpaceLayout(raw)]),
  );
  const collapsedFoldersBySpace = new SvelteMap<string, SvelteSet<string>>(
    Object.entries(initialPersisted.collapsedFolders).map(([id, ids]) => [id, new SvelteSet(ids)]),
  );
  const liveTitles = new SvelteMap<string, SvelteMap<string, string>>();
  let spaceLoadVersion = 0;

  function latestLiveTitle(noteId: string): string | undefined {
    const holders = liveTitles.get(noteId);
    if (holders === undefined || holders.size === 0) return undefined;
    let latest: string | undefined;
    for (const value of holders.values()) latest = value;
    return latest;
  }

  function persistWorkspaceLayout(): void {
    const spaces: Record<string, PersistedSpaceLayout> = {};
    for (const [spaceId, layout] of layoutsBySpace) {
      spaces[spaceId] = serializeSpaceLayout(layout);
    }
    const collapsedFolders: Record<string, readonly string[]> = {};
    for (const [spaceId, set] of collapsedFoldersBySpace) {
      if (set.size > 0) collapsedFolders[spaceId] = [...set];
    }
    writePersistedLayout({
      ...(selectedSpace !== undefined ? { activeSpace: selectedSpace } : {}),
      spaces,
      collapsedFolders,
    });
  }

  const shownNotes = $derived(
    notes.map((note) => {
      const live = latestLiveTitle(note.id);
      return live === undefined || live === note.title ? note : { ...note, title: live };
    }),
  );

  const active = $derived.by((): ActiveSpace | undefined => {
    if (selectedSpace === undefined) return undefined;
    const entry = catalog.entries.find((item) => item.accountId === selectedSpace?.accountId);
    const space = entry?.spaces.find((item) => item.id === selectedSpace?.spaceId);
    return entry && space ? { entry, space } : undefined;
  });

  const currentLayout = $derived.by((): SpaceLayout => {
    if (active === undefined) return singlePaneLayout();
    return layoutsBySpace.get(active.space.id) ?? singlePaneLayout();
  });

  const currentTabs = $derived(activeStrip(currentLayout));
  const openNoteId = $derived(activeNoteId(currentTabs));
  const openNote = $derived(openNoteId === undefined ? undefined : shownNotes.find((note) => note.id === openNoteId));
  const currentHistory = $derived(activeHistory(currentTabs));
  const emptyFolderSet: ReadonlySet<string> = new SvelteSet();
  const currentCollapsedFolders = $derived.by((): ReadonlySet<string> => {
    if (active === undefined) return emptyFolderSet;
    return collapsedFoldersBySpace.get(active.space.id) ?? emptyFolderSet;
  });

  function updateLayout(spaceId: string, updater: (layout: SpaceLayout) => SpaceLayout): void {
    const prev = layoutsBySpace.get(spaceId) ?? singlePaneLayout();
    const next = updater(prev);
    if (next === prev && layoutsBySpace.has(spaceId)) return;
    layoutsBySpace.set(spaceId, next);
    persistWorkspaceLayout();
  }

  function updateActiveLayout(updater: (layout: SpaceLayout) => SpaceLayout): void {
    if (active === undefined) return;
    updateLayout(active.space.id, updater);
  }

  function openNoteFor(side: PaneSide): NoteSummary | undefined {
    const id = activeNoteId(stripFor(currentLayout, side));
    return id === undefined ? undefined : shownNotes.find((note) => note.id === id);
  }

  async function loadSpaceContents(spaceId: string): Promise<void> {
    if (selectedSpace?.spaceId !== spaceId) return;
    const version = ++spaceLoadVersion;
    try {
      const contents = await bridge.workspace.loadSpace(spaceId);
      if (version !== spaceLoadVersion || selectedSpace?.spaceId !== spaceId) return;
      folders = contents.folders;
      notes = contents.notes;
      const validIds = new SvelteSet(contents.notes.map((note) => note.id));
      updateLayout(spaceId, (layout) => pruneLayoutNotes(layout, validIds));
      const collapsedSet = collapsedFoldersBySpace.get(spaceId);
      if (collapsedSet !== undefined && collapsedSet.size > 0) {
        const validFolderIds = new SvelteSet(contents.folders.map((folder) => folder.id));
        let prunedFolders = false;
        for (const id of [...collapsedSet]) {
          if (!validFolderIds.has(id)) {
            collapsedSet.delete(id);
            prunedFolders = true;
          }
        }
        if (prunedFolders) persistWorkspaceLayout();
      }
    } catch (err: unknown) {
      if (version !== spaceLoadVersion || selectedSpace?.spaceId !== spaceId) return;
      actionError = err instanceof Error ? err.message : String(err);
    }
  }

  function enterSpace(accountId: string, spaceId: string): Promise<void> {
    const switching = selectedSpace?.spaceId !== spaceId || selectedSpace?.accountId !== accountId;
    selectedSpace = { accountId, spaceId };
    actionError = undefined;
    if (switching) {
      folders = [];
      notes = [];
      persistWorkspaceLayout();
    }
    return loadSpaceContents(spaceId);
  }

  async function runAction<T>(task: () => Promise<T>): Promise<T | undefined> {
    actionError = undefined;
    try {
      return await task();
    } catch (err: unknown) {
      actionError = err instanceof Error ? err.message : String(err);
      return undefined;
    }
  }

  const sidebar = {
    get open() {
      return sidebarOpen;
    },
    set open(value: boolean) {
      sidebarOpen = value;
    },
    get width() {
      return sidebarWidth;
    },
    resize(px: number): void {
      const clamped = Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(px)));
      sidebarWidth = clamped;
      try {
        window.localStorage.setItem(sidebarWidthKey, String(clamped));
      } catch {
        // Ignore storage access errors.
      }
    },
  };

  const tabs = {
    get layout(): SpaceLayout {
      return currentLayout;
    },
    get isSplit(): boolean {
      return isSplit(currentLayout);
    },
    get activePane(): PaneSide {
      return currentLayout.activePane;
    },
    get strip(): TabStrip {
      return currentTabs;
    },
    get openNoteId(): string | undefined {
      return openNoteId;
    },
    get openNote(): NoteSummary | undefined {
      return openNote;
    },
    openNoteFor,
    focusPane(side: PaneSide): void {
      updateActiveLayout((layout) => focusPane(layout, side));
    },
    toggleSplit(): void {
      updateActiveLayout((layout) => toggleSplit(layout));
    },
    setSplitRatio(ratio: number): void {
      updateActiveLayout((layout) => setSplitRatio(layout, ratio));
    },
    splitWithTab(fromSide: PaneSide, fromIndex: number, targetSide: PaneSide): void {
      updateActiveLayout((layout) => splitWithTab(layout, fromSide, fromIndex, targetSide));
    },
    moveAcross(fromSide: PaneSide, fromIndex: number, toSide: PaneSide, toGap: number): void {
      updateActiveLayout((layout) => moveTabAcrossPanes(layout, fromSide, fromIndex, toSide, toGap));
    },
    /** Opens a Note the active Space lists; any other ID, such as a Note deleted meanwhile, opens nothing. */
    open(noteId: string, mode: OpenMode = "current", side?: PaneSide): void {
      if (!notes.some((note) => note.id === noteId)) return;
      updateActiveLayout((layout) => openInPane(layout, noteId, mode, side));
    },
    select(index: number, side: PaneSide = currentLayout.activePane): void {
      updateActiveLayout((layout) => selectInPane(layout, side, index));
    },
    add(side: PaneSide = currentLayout.activePane): void {
      updateActiveLayout((layout) => addTabInPane(layout, side));
    },
    close(index: number, side: PaneSide = currentLayout.activePane): void {
      updateActiveLayout((layout) => closeTabInPane(layout, side, index));
    },
    closeOthers(index: number, side: PaneSide = currentLayout.activePane): void {
      updateActiveLayout((layout) => closeOtherTabsInPane(layout, side, index));
    },
    move(fromIndex: number, toGap: number, side: PaneSide = currentLayout.activePane): void {
      updateActiveLayout((layout) => moveTabAcrossPanes(layout, side, fromIndex, side, toGap));
    },
  };

  const history = {
    get canBack() {
      return canGoBack(currentHistory);
    },
    get canForward() {
      return canGoForward(currentHistory);
    },
    canBackFor(side: PaneSide): boolean {
      return canGoBack(activeHistory(stripFor(currentLayout, side)));
    },
    canForwardFor(side: PaneSide): boolean {
      return canGoForward(activeHistory(stripFor(currentLayout, side)));
    },
    back(side: PaneSide = currentLayout.activePane): void {
      updateActiveLayout((layout) => stepHistoryInPane(layout, side, goBack));
    },
    forward(side: PaneSide = currentLayout.activePane): void {
      updateActiveLayout((layout) => stepHistoryInPane(layout, side, goForward));
    },
  };

  const folderState = {
    get collapsed(): ReadonlySet<string> {
      return currentCollapsedFolders;
    },
    toggleCollapsed(folderId: string): void {
      if (active === undefined) return;
      let set = collapsedFoldersBySpace.get(active.space.id);
      if (set === undefined) {
        set = new SvelteSet<string>();
        collapsedFoldersBySpace.set(active.space.id, set);
      }
      if (set.has(folderId)) set.delete(folderId);
      else set.add(folderId);
      persistWorkspaceLayout();
    },
    expand(folderId: string): void {
      if (active === undefined) return;
      const set = collapsedFoldersBySpace.get(active.space.id);
      if (set !== undefined && set.delete(folderId)) {
        persistWorkspaceLayout();
      }
    },
  };

  const spaces = {
    enter: enterSpace,
    reload: loadSpaceContents,
    ensureInitial(): void {
      if (active !== undefined) return;
      const saved = initialPersisted.activeSpace;
      if (saved !== undefined) {
        const savedEntry = catalog.entries.find((entry) => entry.accountId === saved.accountId);
        const savedSpace = savedEntry?.spaces.find((space) => space.id === saved.spaceId);
        if (savedEntry && savedSpace) {
          void enterSpace(savedEntry.accountId, savedSpace.id);
          return;
        }
      }
      const firstEntry = catalog.entries.find((entry) => entry.spaces.length > 0);
      const firstSpace = firstEntry?.spaces[0];
      if (firstEntry && firstSpace) {
        void enterSpace(firstEntry.accountId, firstSpace.id);
      } else {
        selectedSpace = undefined;
        folders = [];
        notes = [];
      }
    },
    async create(accountId: string, name: string, look?: Partial<SpaceLook>): Promise<void> {
      const created = await runAction(() => bridge.workspace.createSpace(accountId, name, look));
      if (created !== undefined) {
        await catalog.refresh();
        void enterSpace(accountId, created.id);
      }
    },
    async updateLook(accountId: string, spaceId: string, change: SpaceLookChange): Promise<void> {
      await runAction(() => bridge.workspace.updateSpaceLook(accountId, spaceId, change));
      await catalog.refresh();
    },
  };

  const items = {
    get folders() {
      return folders;
    },
    get notes() {
      return shownNotes;
    },
    /** Shows an open Note's live title everywhere; null clears only `holder`'s claim when its editor closes. */
    showLiveTitle(noteId: string, title: string | null, holder = "default"): void {
      if (title === null) {
        const holders = liveTitles.get(noteId);
        if (holders === undefined) return;
        holders.delete(holder);
        if (holders.size === 0) liveTitles.delete(noteId);
        return;
      }
      let holders = liveTitles.get(noteId);
      if (holders === undefined) {
        holders = new SvelteMap<string, string>();
        liveTitles.set(noteId, holders);
      }
      // Re-insert so the most recently edited holder wins if two editors show the same Note.
      holders.delete(holder);
      holders.set(holder, title);
    },
    async createFolder(parentId: string | null, name: string): Promise<FolderSummary | undefined> {
      if (active === undefined) return undefined;
      const { entry, space } = active;
      const created = await runAction(() => bridge.workspace.createFolder(entry.accountId, space.id, parentId, name));
      if (created !== undefined) {
        await loadSpaceContents(space.id);
        await catalog.refresh();
      }
      return created;
    },
    async renameFolder(folderId: string, name: string): Promise<void> {
      if (active === undefined) return;
      const { entry, space } = active;
      await runAction(() => bridge.workspace.renameFolder(entry.accountId, space.id, folderId, name));
      await loadSpaceContents(space.id);
    },
    /** Creates a Note without opening it, resolving once the Space lists it; undefined after reporting a failure. */
    async addNote(parentId: string | null, title?: string): Promise<NoteSummary | undefined> {
      if (active === undefined) return undefined;
      const { entry, space } = active;
      const created = await runAction(() => bridge.workspace.createNote(entry.accountId, space.id, parentId, title));
      if (created !== undefined) {
        await loadSpaceContents(space.id);
        await catalog.refresh();
      }
      return created;
    },
    async createNote(parentId: string | null, title?: string): Promise<NoteSummary | undefined> {
      const spaceId = active?.space.id;
      const created = await items.addNote(parentId, title);
      if (created !== undefined && spaceId !== undefined) {
        updateLayout(spaceId, (layout) => openInPane(layout, created.id, "current"));
      }
      return created;
    },
    async move(item: TreeItem, parentId: string | null): Promise<void> {
      if (active === undefined) return;
      const { entry, space } = active;
      await runAction(() => bridge.workspace.moveItem(entry.accountId, space.id, item, parentId));
      await loadSpaceContents(space.id);
    },
    async setIcon(item: TreeItem, icon: string | null): Promise<void> {
      if (active === undefined) return;
      const { entry, space } = active;
      await runAction(() => bridge.workspace.setItemIcon(entry.accountId, space.id, item, icon));
      await loadSpaceContents(space.id);
    },
    async remove(item: TreeItem): Promise<void> {
      if (active === undefined) return;
      const { entry, space } = active;
      await runAction(() => bridge.workspace.deleteItem(entry.accountId, space.id, item));
      await loadSpaceContents(space.id);
      await catalog.refresh();
    },
  };

  return {
    get active() {
      return active;
    },
    get actionError() {
      return actionError;
    },
    clearError() {
      actionError = undefined;
    },
    reportError(error: unknown) {
      actionError = error instanceof Error ? error.message : String(error);
    },
    sidebar,
    tabs,
    /** Back and Forward through the Notes viewed in the active Space. */
    history,
    folders: folderState,
    spaces,
    items,
  };
}

export type WorkspaceController = ReturnType<typeof createWorkspaceController>;

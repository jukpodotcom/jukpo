// Decomposed Svelte 5 workspace controller grouped into cohesive navigation, sidebar, tabs, and item sub-objects.
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import type {
  AccountCatalog,
  Bridge,
  FolderSummary,
  NoteSummary,
  Person,
  SpaceLook,
  SpaceLookChange,
  SpaceSummary,
  TreeItem,
} from "../bridge";
import type { CatalogStore } from "./catalog.svelte";
import {
  canGoBack,
  canGoForward,
  currentEntry,
  emptyHistory,
  goBack,
  goForward,
  pruneHistory,
  pushHistory,
  type NavHistory,
} from "./nav-history";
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
  type OpenMode,
  type TabStrip,
} from "./tabs";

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
  let selectedSpace = $state<{ accountId: string; spaceId: string } | undefined>(undefined);
  let sidebarOpen = $state(true);
  let sidebarWidth = $state(readSidebarWidth());
  let folders = $state<FolderSummary[]>([]);
  let notes = $state<NoteSummary[]>([]);
  let actionError = $state<string | undefined>(undefined);
  const tabsBySpace = new SvelteMap<string, TabStrip>();
  const historyBySpace = new SvelteMap<string, NavHistory>();
  const liveTitles = new SvelteMap<string, string>();
  let spaceLoadVersion = 0;

  const shownNotes = $derived(
    notes.map((note) => {
      const live = liveTitles.get(note.id);
      return live === undefined || live === note.title ? note : { ...note, title: live };
    }),
  );

  const active = $derived.by((): ActiveSpace | undefined => {
    if (selectedSpace === undefined) return undefined;
    const entry = catalog.entries.find((item) => item.accountId === selectedSpace?.accountId);
    const space = entry?.spaces.find((item) => item.id === selectedSpace?.spaceId);
    return entry && space ? { entry, space } : undefined;
  });

  const currentTabs = $derived.by((): TabStrip => {
    if (active === undefined) return emptyTabs();
    return tabsBySpace.get(active.space.id) ?? emptyTabs();
  });

  // Until the Server lists a Space's members, its people are the signed-in Accounts on the Space's Server.
  const people = $derived.by((): Person[] => {
    const server = active?.space.serverAddress;
    return catalog.entries
      .filter((entry) => entry.account.serverAddress === server)
      .map(({ account }) => ({ username: account.username, displayName: account.displayName }));
  });

  const openNoteId = $derived(activeNoteId(currentTabs));
  const openNote = $derived(openNoteId === undefined ? undefined : shownNotes.find((note) => note.id === openNoteId));

  const currentHistory = $derived.by((): NavHistory => {
    if (active === undefined) return emptyHistory();
    return historyBySpace.get(active.space.id) ?? emptyHistory();
  });

  // Every change of tabs records the Note it leaves showing, so Back returns to it whichever way it was opened.
  function updateTabs(spaceId: string, updater: (strip: TabStrip) => TabStrip): void {
    const next = updater(tabsBySpace.get(spaceId) ?? emptyTabs());
    tabsBySpace.set(spaceId, next);
    const shown = activeNoteId(next);
    if (shown !== undefined) {
      historyBySpace.set(spaceId, pushHistory(historyBySpace.get(spaceId) ?? emptyHistory(), shown));
    }
  }

  // Shows the Note `step` lands on in the current tab without recording it again.
  function travel(step: (history: NavHistory) => NavHistory): void {
    if (active === undefined) return;
    const spaceId = active.space.id;
    const next = step(historyBySpace.get(spaceId) ?? emptyHistory());
    const noteId = currentEntry(next);
    if (noteId === undefined) return;
    historyBySpace.set(spaceId, next);
    updateTabs(spaceId, (strip) => openTab(strip, noteId, "current"));
  }

  function updateActiveTabs(updater: (strip: TabStrip) => TabStrip): void {
    if (active === undefined) return;
    updateTabs(active.space.id, updater);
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
      historyBySpace.set(spaceId, pruneHistory(historyBySpace.get(spaceId) ?? emptyHistory(), validIds));
      updateTabs(spaceId, (strip) => pruneMissingNotes(strip, validIds));
    } catch (err: unknown) {
      if (version !== spaceLoadVersion || selectedSpace?.spaceId !== spaceId) return;
      actionError = err instanceof Error ? err.message : String(err);
    }
  }

  function enterSpace(accountId: string, spaceId: string): void {
    const switching = selectedSpace?.spaceId !== spaceId;
    selectedSpace = { accountId, spaceId };
    actionError = undefined;
    if (switching) {
      folders = [];
      notes = [];
    }
    void loadSpaceContents(spaceId);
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
    get strip() {
      return currentTabs;
    },
    get openNoteId() {
      return openNoteId;
    },
    get openNote() {
      return openNote;
    },
    open(noteId: string, mode: OpenMode = "current"): void {
      updateActiveTabs((strip) => openTab(strip, noteId, mode));
    },
    select(index: number): void {
      updateActiveTabs((strip) => selectTab(strip, index));
    },
    add(): void {
      updateActiveTabs((strip) => addEmptyTab(strip));
    },
    close(index: number): void {
      updateActiveTabs((strip) => closeTab(strip, index));
    },
    closeOthers(index: number): void {
      updateActiveTabs((strip) => closeOtherTabs(strip, index));
    },
    move(fromIndex: number, toGap: number): void {
      updateActiveTabs((strip) => moveTab(strip, fromIndex, toGap));
    },
  };

  const history = {
    get canBack() {
      return canGoBack(currentHistory);
    },
    get canForward() {
      return canGoForward(currentHistory);
    },
    back(): void {
      travel(goBack);
    },
    forward(): void {
      travel(goForward);
    },
  };

  const spaces = {
    enter: enterSpace,
    reload: loadSpaceContents,
    ensureInitial(): void {
      if (active !== undefined) return;
      const firstEntry = catalog.entries.find((entry) => entry.spaces.length > 0);
      const firstSpace = firstEntry?.spaces[0];
      if (firstEntry && firstSpace) {
        enterSpace(firstEntry.accountId, firstSpace.id);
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
        enterSpace(accountId, created.id);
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
    /** Shows an open Note's live title everywhere at once; null returns to the stored title once its editor closes. */
    showLiveTitle(noteId: string, title: string | null): void {
      if (title === null) liveTitles.delete(noteId);
      else liveTitles.set(noteId, title);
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
        updateTabs(spaceId, (strip) => openTab(strip, created.id, "current"));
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
    /** People who may read the active Space, for "@" mentions. */
    get people() {
      return people;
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
    spaces,
    items,
  };
}

export type WorkspaceController = ReturnType<typeof createWorkspaceController>;

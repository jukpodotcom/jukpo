// Decomposed Svelte 5 workspace controller grouped into navigation, sidebar, split tabs, folder state, and items.
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import {
  spaceRefusalMessages,
  type AccountCatalog,
  type Bridge,
  type FolderSummary,
  type MemberChange,
  type NoteKind,
  type NoteSummary,
  type SpaceLook,
  type SpaceLookChange,
  type SpaceSummary,
  type TrashItem,
  type TreeItem,
} from "../bridge";
import type { CatalogStore } from "./catalog.svelte";
import {
  deserializeSpaceLayout,
  readPersistedLayout,
  serializeSpaceLayout,
  writePersistedLayout,
  type PersistedSpaceLayout,
} from "./layout-storage";
import { createLiveTitles } from "./live-titles.svelte";
import { canGoBack, canGoForward, goBack, goForward } from "./nav-history";
import {
  activeStrip,
  addTabInPane,
  closeOtherTabsInPane,
  closeTabInPane,
  focusPane,
  insertNoteInPane,
  isSplit,
  moveTabAcrossPanes,
  openInPane,
  pruneLayoutNotes,
  selectInPane,
  setSplitRatio,
  singlePaneLayout,
  splitWithNote,
  splitWithTab,
  stepHistoryInPane,
  stripFor,
  toggleSplit,
  type PaneId,
  type SpaceLayout,
  type SplitEdge,
  type SplitId,
} from "./split-layout";
import { activeHistory, activeNoteId, type OpenMode, type TabStrip } from "./tabs";
import { themeChoice } from "./theme-choice.svelte";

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

export function createWorkspaceController(
  bridge: Bridge,
  catalog: CatalogStore,
  onSpaceReverted?: (accountId: string, spaceId: string) => void,
) {
  const initialPersisted = readPersistedLayout();
  const restoreLayout = themeChoice.current.restoreLayoutOnStartup;

  let selectedSpace = $state<{ accountId: string; spaceId: string } | undefined>(undefined);
  let sidebarOpen = $state(true);
  let sidebarWidth = $state(readSidebarWidth());
  let folders = $state<FolderSummary[]>([]);
  let notes = $state<NoteSummary[]>([]);
  let trash = $state.raw<TrashItem[]>([]);
  let actionError = $state<string | undefined>(undefined);
  const layoutsBySpace = new SvelteMap<string, SpaceLayout>(
    restoreLayout ? Object.entries(initialPersisted.spaces).map(([id, raw]) => [id, deserializeSpaceLayout(raw)]) : [],
  );
  const collapsedFoldersBySpace = new SvelteMap<string, SvelteSet<string>>(
    Object.entries(initialPersisted.collapsedFolders).map(([id, ids]) => [id, new SvelteSet(ids)]),
  );
  const liveTitles = createLiveTitles();
  const spaceRevisions = new SvelteMap<string, number>();
  let spaceLoadVersion = 0;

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
      const live = liveTitles.titleFor(note.id);
      return live === undefined || live === note.title ? note : { ...note, title: live };
    }),
  );

  const active = $derived.by((): ActiveSpace | undefined => {
    if (selectedSpace === undefined) return undefined;
    const entry = catalog.entries.find((item) => item.accountId === selectedSpace?.accountId);
    const space = entry?.spaces.find((item) => item.id === selectedSpace?.spaceId);
    return entry && space ? { entry, space } : undefined;
  });

  const defaultLayout = singlePaneLayout();
  const currentLayout = $derived.by((): SpaceLayout => {
    if (active === undefined) return defaultLayout;
    return layoutsBySpace.get(active.space.id) ?? defaultLayout;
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
    const prev = layoutsBySpace.get(spaceId) ?? defaultLayout;
    const next = updater(prev);
    if (next === prev && layoutsBySpace.has(spaceId)) return;
    layoutsBySpace.set(spaceId, next);
    persistWorkspaceLayout();
  }

  function updateActiveLayout(updater: (layout: SpaceLayout) => SpaceLayout): void {
    if (active === undefined) return;
    updateLayout(active.space.id, updater);
  }

  function openNoteFor(paneId: PaneId): NoteSummary | undefined {
    const id = activeNoteId(stripFor(currentLayout, paneId));
    return id === undefined ? undefined : shownNotes.find((note) => note.id === id);
  }

  async function loadSpaceContents(spaceId: string): Promise<void> {
    if (selectedSpace?.spaceId !== spaceId) return;
    const version = ++spaceLoadVersion;
    // A Lease-locked Space shows nothing of its tree until unlocked (D7), and asking for it would only be refused.
    if (active?.space.id === spaceId && active.space.locked) {
      folders = [];
      notes = [];
      trash = [];
      return;
    }
    try {
      const [contents, trashItems] = await Promise.all([bridge.spaces.load(spaceId), bridge.trash.list(spaceId)]);
      if (version !== spaceLoadVersion || selectedSpace?.spaceId !== spaceId) return;
      folders = contents.folders;
      notes = contents.notes;
      trash = trashItems;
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
      const message = err instanceof Error ? err.message : String(err);
      if (message === spaceRefusalMessages.noAccess || message === spaceRefusalMessages.locked) {
        void refreshCatalog().then(ensureInitial);
        return;
      }
      actionError = message;
    }
  }

  function enterSpace(accountId: string, spaceId: string): Promise<void> {
    const switching = selectedSpace?.spaceId !== spaceId || selectedSpace?.accountId !== accountId;
    selectedSpace = { accountId, spaceId };
    actionError = undefined;
    if (switching) {
      folders = [];
      notes = [];
      trash = [];
      persistWorkspaceLayout();
    }
    return loadSpaceContents(spaceId);
  }

  // Spaces this Device's User chose to leave, hand over, delete, or drop; any other that vanishes was taken away.
  const removing = new SvelteSet<string>();
  let vanishedName = $state<string | undefined>(undefined);

  /** Rereads the catalog, noticing when the viewed Space was taken away and reloading it when its Lease lock flips. */
  async function refreshCatalog(): Promise<void> {
    const before = active;
    await catalog.refresh();
    if (
      before === undefined ||
      selectedSpace?.accountId !== before.entry.accountId ||
      selectedSpace.spaceId !== before.space.id
    ) {
      return;
    }
    if (active === undefined) {
      if (!removing.has(before.space.id)) vanishedName = before.space.name;
    } else if (active.space.locked !== before.space.locked) {
      await loadSpaceContents(active.space.id);
    }
  }

  async function removeSpace(accountId: string, spaceId: string, task: () => Promise<void>): Promise<void> {
    removing.add(spaceId);
    try {
      await task();
      const wasSelected = selectedSpace?.spaceId === spaceId && selectedSpace.accountId === accountId;
      await refreshCatalog();
      if (wasSelected && active === undefined) ensureInitial();
    } finally {
      removing.delete(spaceId);
    }
  }

  function ensureInitial(): void {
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
      trash = [];
    }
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
    get activePaneId(): PaneId {
      return currentLayout.activePaneId;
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
    focusPane(paneId: PaneId): void {
      updateActiveLayout((layout) => focusPane(layout, paneId));
    },
    toggleSplit(): void {
      updateActiveLayout((layout) => toggleSplit(layout));
    },
    setSplitRatio(splitId: SplitId, ratio: number): void {
      updateActiveLayout((layout) => setSplitRatio(layout, splitId, ratio));
    },
    splitWithTab(fromPaneId: PaneId, fromIndex: number, targetPaneId: PaneId, edge: SplitEdge): void {
      updateActiveLayout((layout) => splitWithTab(layout, fromPaneId, fromIndex, targetPaneId, edge));
    },
    splitWithNote(noteId: string, targetPaneId: PaneId, edge: SplitEdge): void {
      if (!notes.some((note) => note.id === noteId)) return;
      updateActiveLayout((layout) => splitWithNote(layout, noteId, targetPaneId, edge));
    },
    insertNote(noteId: string, targetPaneId: PaneId, toGap: number): void {
      if (!notes.some((note) => note.id === noteId)) return;
      updateActiveLayout((layout) => insertNoteInPane(layout, noteId, targetPaneId, toGap));
    },
    moveAcross(fromPaneId: PaneId, fromIndex: number, toPaneId: PaneId, toGap: number): void {
      updateActiveLayout((layout) => moveTabAcrossPanes(layout, fromPaneId, fromIndex, toPaneId, toGap));
    },
    /** Opens a Note the active Space lists; any other ID, such as a Note deleted meanwhile, opens nothing. */
    open(noteId: string, mode: OpenMode = "current", paneId?: PaneId): void {
      if (!notes.some((note) => note.id === noteId)) return;
      updateActiveLayout((layout) => openInPane(layout, noteId, mode, paneId));
    },
    select(index: number, paneId: PaneId = currentLayout.activePaneId): void {
      updateActiveLayout((layout) => selectInPane(layout, paneId, index));
    },
    add(paneId: PaneId = currentLayout.activePaneId): void {
      updateActiveLayout((layout) => addTabInPane(layout, paneId));
    },
    close(index: number, paneId: PaneId = currentLayout.activePaneId): void {
      updateActiveLayout((layout) => closeTabInPane(layout, paneId, index));
    },
    closeOthers(index: number, paneId: PaneId = currentLayout.activePaneId): void {
      updateActiveLayout((layout) => closeOtherTabsInPane(layout, paneId, index));
    },
    move(fromIndex: number, toGap: number, paneId: PaneId = currentLayout.activePaneId): void {
      updateActiveLayout((layout) => moveTabAcrossPanes(layout, paneId, fromIndex, paneId, toGap));
    },
  };

  const history = {
    get canBack() {
      return canGoBack(currentHistory);
    },
    get canForward() {
      return canGoForward(currentHistory);
    },
    canBackFor(paneId: PaneId): boolean {
      return canGoBack(activeHistory(stripFor(currentLayout, paneId)));
    },
    canForwardFor(paneId: PaneId): boolean {
      return canGoForward(activeHistory(stripFor(currentLayout, paneId)));
    },
    back(paneId: PaneId = currentLayout.activePaneId): void {
      updateActiveLayout((layout) => stepHistoryInPane(layout, paneId, goBack));
    },
    forward(paneId: PaneId = currentLayout.activePaneId): void {
      updateActiveLayout((layout) => stepHistoryInPane(layout, paneId, goForward));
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
    /** Rereads the catalog, then enters a Space when none is shown, such as at launch or after losing one. */
    async refresh(): Promise<void> {
      await refreshCatalog();
      ensureInitial();
    },
    /** The name of the viewed Space when it vanished without this User removing it, until dismissed. */
    get vanished(): string | undefined {
      return vanishedName;
    },
    dismissVanished(): void {
      vanishedName = undefined;
    },
    async create(accountId: string, name: string, look?: Partial<SpaceLook>): Promise<void> {
      const created = await runAction(() => bridge.spaces.create(accountId, name, look));
      if (created !== undefined) {
        await refreshCatalog();
        void enterSpace(accountId, created.id);
      }
    },
    async updateLook(accountId: string, spaceId: string, change: SpaceLookChange): Promise<void> {
      await runAction(() => bridge.spaces.updateLook(accountId, spaceId, change));
      await refreshCatalog();
    },
    /** Grants, recasts, and removes Members; throws for the caller to show, since only the Owner's dialog asks. */
    async updateMembers(accountId: string, spaceId: string, changes: readonly MemberChange[]) {
      const result = await bridge.spaces.updateMembers(accountId, spaceId, changes);
      await refreshCatalog();
      return result;
    },
    /** Leaves a Space the User does not own (M15), entering another when it was shown; throws on refusal. */
    leave(accountId: string, spaceId: string): Promise<void> {
      return removeSpace(accountId, spaceId, () => bridge.spaces.leave(accountId, spaceId));
    },
    /** Hands an owned Space to a current Member and leaves it (M16); throws on refusal. */
    handOver(accountId: string, spaceId: string, toUsername: string): Promise<void> {
      return removeSpace(accountId, spaceId, () => bridge.spaces.handOver(accountId, spaceId, toUsername));
    },
    /** Deletes an owned Space for every Member (D1); throws on refusal. */
    remove(accountId: string, spaceId: string): Promise<void> {
      return removeSpace(accountId, spaceId, () => bridge.spaces.remove(accountId, spaceId));
    },
    /** Drops refused edits, or one Page's, reverting to the Server's state; a lost Space goes with them (N13). */
    async dropRefusedEdits(accountId: string, spaceId: string, noteId?: string): Promise<void> {
      const markReverted = () => {
        onSpaceReverted?.(accountId, spaceId);
        spaceRevisions.set(spaceId, (spaceRevisions.get(spaceId) ?? 0) + 1);
      };
      const space = catalog.entries
        .find((entry) => entry.accountId === accountId)
        ?.spaces.find((each) => each.id === spaceId);
      if (space?.refusal === "not-a-member" && noteId === undefined) {
        await removeSpace(accountId, spaceId, async () => {
          await bridge.spaces.dropRefusedEdits(accountId, spaceId);
          markReverted();
        });
        return;
      }
      await bridge.spaces.dropRefusedEdits(accountId, spaceId, noteId);
      if (noteId === undefined) markReverted();
      await refreshCatalog();
      await loadSpaceContents(spaceId);
    },
    revisionOf(spaceId: string): number {
      return spaceRevisions.get(spaceId) ?? 0;
    },
    /** Opens the Account's Lease-locked Spaces with its Password, checked on this Device (D7). */
    async unlock(accountId: string, password: string): Promise<boolean> {
      const unlocked = await bridge.spaces.unlockOffline(accountId, password);
      if (unlocked) await refreshCatalog();
      return unlocked;
    },
  };

  const items = {
    get folders() {
      return folders;
    },
    get notes() {
      return shownNotes;
    },
    get trash(): readonly TrashItem[] {
      return trash;
    },
    /** Shows an open Note's live title everywhere; null clears only `holder`'s claim when its editor closes. */
    showLiveTitle(noteId: string, title: string | null, holder = "default"): void {
      liveTitles.claim(noteId, title, holder);
    },
    async createFolder(parentId: string | null, name: string): Promise<FolderSummary | undefined> {
      if (active === undefined) return undefined;
      const { entry, space } = active;
      const created = await runAction(() => bridge.tree.createFolder(entry.accountId, space.id, parentId, name));
      if (created !== undefined) {
        await loadSpaceContents(space.id);
        await refreshCatalog();
      }
      return created;
    },
    async renameFolder(folderId: string, name: string): Promise<void> {
      if (active === undefined) return;
      const { entry, space } = active;
      await runAction(() => bridge.tree.renameFolder(entry.accountId, space.id, folderId, name));
      await loadSpaceContents(space.id);
    },
    /** Creates a Note or standalone Base without opening it, resolving once the Space lists it. */
    async addNote(parentId: string | null, title?: string, kind?: NoteKind): Promise<NoteSummary | undefined> {
      if (active === undefined) return undefined;
      const { entry, space } = active;
      const created = await runAction(() => bridge.notes.create(entry.accountId, space.id, parentId, title, kind));
      if (created !== undefined) {
        await loadSpaceContents(space.id);
        await refreshCatalog();
      }
      return created;
    },
    async createNote(parentId: string | null, title?: string, kind?: NoteKind): Promise<NoteSummary | undefined> {
      const spaceId = active?.space.id;
      const created = await items.addNote(parentId, title, kind);
      if (created !== undefined && spaceId !== undefined) {
        updateLayout(spaceId, (layout) => openInPane(layout, created.id, "current"));
      }
      return created;
    },
    async move(item: TreeItem, parentId: string | null): Promise<void> {
      if (active === undefined) return;
      const { entry, space } = active;
      await runAction(() => bridge.tree.move(entry.accountId, space.id, item, parentId));
      await loadSpaceContents(space.id);
    },
    async setIcon(item: TreeItem, icon: string | null): Promise<void> {
      if (active === undefined) return;
      const { entry, space } = active;
      await runAction(() => bridge.tree.setIcon(entry.accountId, space.id, item, icon));
      await loadSpaceContents(space.id);
    },
    async remove(item: TreeItem): Promise<boolean> {
      if (active === undefined) return false;
      const { entry, space } = active;
      const plain: TreeItem = { kind: item.kind, id: item.id };
      const ok =
        (await runAction(async () => {
          await bridge.trash.add(entry.accountId, space.id, plain);
          return true;
        })) ?? false;
      await loadSpaceContents(space.id);
      await refreshCatalog();
      return ok;
    },
    async restore(item: TreeItem): Promise<boolean> {
      if (active === undefined) return false;
      const { entry, space } = active;
      const plain: TreeItem = { kind: item.kind, id: item.id };
      await bridge.trash.restore(entry.accountId, space.id, plain);
      await loadSpaceContents(space.id);
      await refreshCatalog();
      return true;
    },
    async erase(item: TreeItem): Promise<boolean> {
      if (active === undefined) return false;
      const { entry, space } = active;
      const plain: TreeItem = { kind: item.kind, id: item.id };
      await bridge.trash.erase(entry.accountId, space.id, plain);
      await loadSpaceContents(space.id);
      await refreshCatalog();
      return true;
    },
    async emptyTrash(): Promise<boolean> {
      if (active === undefined) return false;
      const { entry, space } = active;
      await bridge.trash.empty(entry.accountId, space.id);
      await loadSpaceContents(space.id);
      await refreshCatalog();
      return true;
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

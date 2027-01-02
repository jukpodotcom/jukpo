<!-- Mobile single-pane workspace: a Spaces → Folders and Notes → Note stack over the shared workspace controller. -->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { NoteAnchor } from "@jukpo/core/wikilinks";
  import {
    CLOSE_FLUSH_BUDGET_MS,
    type Account,
    type AccountCatalog,
    type Bridge,
    type FolderSummary,
    type NoteKind,
    type NoteSummary,
    type SpaceSummary,
    type TreeItem,
  } from "../../bridge";
  import { createCatalogStore } from "../catalog.svelte";
  import { createConnectionAlerts } from "../connection-alerts.svelte";
  import { createNoteSortPreference } from "../note-sort-preference.svelte";
  import { createOpenNotes } from "../open-notes";
  import type { SettingsTab } from "../server-admin";
  import { spaceBannerFor, spaceCapabilities } from "../space-access";
  import { createSpaceSearch } from "../space-search";
  import { ancestorsOf, findReadme, isDescendant, noteDisplayTitle, noteSortOptions } from "../tree";
  import { createUndoToast } from "../undo-toast.svelte";
  import { createWorkspaceController, type ActiveSpace } from "../workspace.svelte";
  import ActionSheet from "./ActionSheet.svelte";
  import AppSettingsDialog from "./AppSettingsDialog.svelte";
  import type { MenuAction } from "./ContextMenu.svelte";
  import DeleteSpaceDialog from "./DeleteSpaceDialog.svelte";
  import EditSpaceDialog from "./EditSpaceDialog.svelte";
  import Icon from "./Icon.svelte";
  import IconPicker from "./IconPicker.svelte";
  import LeaveSpaceDialog from "./LeaveSpaceDialog.svelte";
  import MobileBar from "./MobileBar.svelte";
  import MobileNote from "./MobileNote.svelte";
  import MobileSettings from "./MobileSettings.svelte";
  import MobileSpaceContents from "./MobileSpaceContents.svelte";
  import MobileSpaces from "./MobileSpaces.svelte";
  import NameSheet from "./NameSheet.svelte";
  import RefusedEditsDialog from "./RefusedEditsDialog.svelte";
  import SearchPanel from "./SearchPanel.svelte";
  import ShareSpaceDialog from "./ShareSpaceDialog.svelte";
  import SpaceStateBanner from "./SpaceStateBanner.svelte";
  import { allowsSpaceAction, hasSpaceActions, spaceMenuActions, type SpaceAction } from "./space-actions";
  import TrashPanel from "./TrashPanel.svelte";
  import UnlockSpacesGate from "./UnlockSpacesGate.svelte";
  import VersionHistory from "./VersionHistory.svelte";

  let {
    bridge,
    onadd,
    onaccountschange,
  }: {
    bridge: Bridge;
    onadd: () => void;
    onaccountschange: (next: Account[]) => void;
  } = $props();

  // A Note pane remembers the Folder it was opened from so Back still works if the Note disappears.
  type Pane =
    | { kind: "spaces" }
    | { kind: "contents"; folderId: string | null }
    | { kind: "note"; noteId: string; folderId: string | null };

  type View =
    | { kind: "spaces" }
    | { kind: "locked"; active: ActiveSpace }
    | { kind: "contents"; active: ActiveSpace; folder: FolderSummary | undefined }
    | { kind: "note"; active: ActiveSpace; note: NoteSummary };

  type SheetScope = { spaceId: string; needs: "view" | "edit" };

  type Sheet =
    | { kind: "actions"; label: string; actions: MenuAction[]; scope?: SheetScope }
    | { kind: "space-options"; accountId: string; spaceId: string }
    | {
        kind: "name";
        title: string;
        label: string;
        confirm: string;
        initial?: string;
        scope?: SheetScope;
        submit: (name: string) => void;
      };

  // svelte-ignore state_referenced_locally
  const catalog = createCatalogStore(bridge);
  // svelte-ignore state_referenced_locally
  const workspace = createWorkspaceController(bridge, catalog, (accountId, spaceId) =>
    openNotes.evictSpace(accountId, spaceId),
  );
  // svelte-ignore state_referenced_locally
  const openNotes = createOpenNotes(
    bridge.notes,
    bridge.versions,
    (error) => workspace.reportError(error),
    (ref) => {
      const toastPage = undoToast.current?.page;
      if (
        toastPage !== undefined &&
        toastPage.accountId === ref.accountId &&
        toastPage.spaceId === ref.spaceId &&
        toastPage.noteId === ref.noteId
      ) {
        undoToast.clear();
      }
    },
  );
  // svelte-ignore state_referenced_locally
  const spaceSearch = createSpaceSearch(bridge.index, openNotes);
  const noteSort = createNoteSortPreference();

  let pane = $state.raw<Pane>({ kind: "spaces" });
  // The Space the User opened; any other the controller enters, such as after this one is lost, leaves them at Spaces.
  let shownSpace = $state.raw<{ accountId: string; spaceId: string } | undefined>(undefined);
  let sheet = $state.raw<Sheet | undefined>(undefined);
  // The Space dialog open, named by IDs so it follows the catalog and closes once its action no longer applies.
  let spaceDialog = $state.raw<{ accountId: string; spaceId: string; action: SpaceAction } | undefined>(undefined);
  let iconTarget = $state.raw<{ item: TreeItem; current: string | null } | undefined>(undefined);
  type SettingsModal = { kind: "accounts"; initial?: SettingsTab } | { kind: "app-settings" };
  let settingsModal = $state.raw<SettingsModal | undefined>(undefined);
  let showTrash = $state(false);
  let showVersions = $state(false);
  const undoToast = createUndoToast();
  let searchTarget = $state.raw<
    { spaceId: string; folder?: { id: string; name: string }; scopeName?: string } | undefined
  >(undefined);
  let searchPanel = $state<SearchPanel | undefined>(undefined);
  let homeVersion = $state(0);
  let tasksVersion = $state(0);
  let commentsVersion = $state(0);
  let navSeq = 0;
  let keyboardInset = $state(0);

  const view = $derived.by((): View => {
    const active = workspace.active;
    if (
      pane.kind === "spaces" ||
      active === undefined ||
      active.entry.accountId !== shownSpace?.accountId ||
      active.space.id !== shownSpace.spaceId
    ) {
      return { kind: "spaces" };
    }
    if (active.space.locked) return { kind: "locked", active };
    if (pane.kind === "note") {
      const noteId = pane.noteId;
      const note = workspace.items.notes.find((candidate) => candidate.id === noteId);
      if (note !== undefined) return { kind: "note", active, note };
    }
    return { kind: "contents", active, folder: folderById(pane.folderId) };
  });

  const connectionAlerts = createConnectionAlerts(
    () => catalog.entries,
    () => {
      if (view.kind === "spaces") return catalog.entries;
      if (workspace.active === undefined) return [];
      const { entry } = workspace.active;
      if (view.kind === "locked" && entry.connection === "offline") return [];
      return [entry];
    },
  );
  const connectionAlert = $derived(connectionAlerts.current);

  const openSpaceId = $derived(view.kind === "spaces" || view.kind === "locked" ? undefined : view.active.space.id);
  const canEdit = $derived(view.kind !== "spaces" && spaceCapabilities(view.active.space).canEdit);

  const spaceSheetView = $derived.by(() => {
    if (sheet?.kind !== "space-options") return undefined;
    const { accountId, spaceId } = sheet;
    const entry = catalog.entries.find((each) => each.accountId === accountId);
    const space = entry?.spaces.find((each) => each.id === spaceId);
    if (entry === undefined || space === undefined) return undefined;
    const actions = spaceMenuActions(space, (action) => (spaceDialog = { accountId, spaceId, action }));
    return actions.length === 0 ? undefined : { label: space.name, actions };
  });

  const dialogTarget = $derived.by(() => {
    if (spaceDialog === undefined) return undefined;
    const { accountId, spaceId, action } = spaceDialog;
    const entry = catalog.entries.find((each) => each.accountId === accountId);
    const space = entry?.spaces.find((each) => each.id === spaceId);
    return entry !== undefined && space !== undefined && allowsSpaceAction(space, action)
      ? { entry, space, action }
      : undefined;
  });
  $effect(() => {
    if (dialogTarget === undefined) spaceDialog = undefined;
  });
  const covered = $derived(
    settingsModal !== undefined ||
      searchTarget !== undefined ||
      showTrash ||
      sheet !== undefined ||
      dialogTarget !== undefined ||
      iconTarget !== undefined ||
      (showVersions && view.kind === "note"),
  );
  $effect(() => {
    if (sheet?.kind === "space-options" && spaceSheetView === undefined) sheet = undefined;
  });

  // Leaving, losing, or locking a Space closes its Trash, search, Undo toast, and sheets; demotion closes edit UI.
  // Version history belongs to the Page shown, so leaving the Page closes it.
  $effect(() => {
    if (view.kind !== "note") {
      showVersions = false;
      pendingAnchor = undefined;
    }
    if (view.kind === "spaces" || view.kind === "locked") {
      searchTarget = undefined;
      showTrash = false;
      undoToast.clear();
    }
    if (sheet !== undefined && sheet.kind !== "space-options" && sheet.scope !== undefined) {
      if (sheet.scope.spaceId !== openSpaceId || (sheet.scope.needs === "edit" && !canEdit)) {
        sheet = undefined;
      }
    }
    if (!canEdit) {
      iconTarget = undefined;
      undoToast.clear();
    }
  });

  onMount(() => {
    void workspace.spaces.refresh();
    const unsubscribe = bridge.onWorkspaceEvent((event) => {
      if (event.kind === "catalog-changed") {
        void workspace.spaces.refresh().then(async () => {
          await tick();
          if (view.kind === "note") commentsVersion++;
        });
      } else if (event.kind === "comments-changed") {
        if (view.kind === "note") commentsVersion++;
      } else if (event.kind === "space-changed") {
        homeVersion++;
        if (workspace.active?.space.id === event.spaceId) {
          tasksVersion++;
          void workspace.spaces.reload(event.spaceId);
          spaceSearch.refreshIfIdle(searchPanel);
        }
      } else if (event.kind === "note-updated") {
        openNotes.applyRemoteUpdate(event.spaceId, event.noteId, event.update);
        homeVersion++;
        if (workspace.active?.space.id === event.spaceId) {
          tasksVersion++;
        }
      }
    });
    const unregister = bridge.onBeforeClose(() => openNotes.flushForClose({ retryBudgetMs: CLOSE_FLUSH_BUDGET_MS }));
    return () => {
      unsubscribe();
      unregister();
      undoToast.clear();
      void openNotes.dispose();
    };
  });

  // An on-screen keyboard shrinks only the visual viewport on iOS, so the pane ends where the keyboard begins.
  onMount(() => {
    const viewport = window.visualViewport;
    if (viewport === null) return;
    const measure = (): void => {
      keyboardInset =
        viewport.scale > 1.01 ? 0 : Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
    };
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
    };
  });

  function folderById(folderId: string | null): FolderSummary | undefined {
    return folderId === null ? undefined : workspace.items.folders.find((folder) => folder.id === folderId);
  }

  function backTo(active: ActiveSpace, folderId: string | null): { to: string; onclick: () => void } {
    const folder = folderById(folderId);
    return {
      to: folder?.name ?? active.space.name,
      onclick: () => {
        pendingAnchor = undefined;
        pane = { kind: "contents", folderId: folder?.id ?? null };
      },
    };
  }

  let pendingAnchor = $state<{ noteId: string; anchor: NoteAnchor; seq: number }>();
  let anchorSeq = 0;

  function openNoteInPane(noteId: string, fallbackFolderId: string | null, anchor?: NoteAnchor): void {
    const target = workspace.items.notes.find((candidate) => candidate.id === noteId);
    pane = { kind: "note", noteId, folderId: target !== undefined ? target.parentId : fallbackFolderId };
    pendingAnchor = anchor === undefined ? undefined : { noteId, anchor, seq: ++anchorSeq };
  }

  function enterSpace(accountId: string, spaceId: string): void {
    navSeq++;
    shownSpace = { accountId, spaceId };
    searchTarget = undefined;
    showTrash = false;
    pendingAnchor = undefined;
    undoToast.clear();
    workspace.spaces.enter(accountId, spaceId);
    pane = { kind: "contents", folderId: null };
  }

  async function openRecentPage(accountId: string, spaceId: string, noteId: string): Promise<void> {
    const seq = ++navSeq;
    shownSpace = { accountId, spaceId };
    searchTarget = undefined;
    showTrash = false;
    pendingAnchor = undefined;
    undoToast.clear();
    await workspace.spaces.enter(accountId, spaceId);
    if (seq === navSeq && workspace.active?.space.id === spaceId) {
      const target = workspace.items.notes.find((candidate) => candidate.id === noteId);
      if (target) pane = { kind: "note", noteId: target.id, folderId: target.parentId };
    }
  }

  function askName(request: Omit<Extract<Sheet, { kind: "name" }>, "kind">): void {
    sheet = { kind: "name", ...request };
  }

  function askNewSpace(entry: AccountCatalog): void {
    askName({
      title: "New space",
      label: "Space name",
      confirm: "Create space",
      submit: async (name) => {
        const before = workspace.active?.space.id;
        await workspace.spaces.create(entry.accountId, name);
        const after = workspace.active?.space.id;
        if (after !== undefined && after !== before) {
          navSeq++;
          shownSpace = { accountId: entry.accountId, spaceId: after };
          searchTarget = undefined;
          showTrash = false;
          undoToast.clear();
          pane = { kind: "contents", folderId: null };
        }
      },
    });
  }

  function showSortMenu(spaceId: string): void {
    sheet = {
      kind: "actions",
      label: "Sort pages",
      scope: { spaceId, needs: "view" },
      actions: noteSortOptions.map((option) => ({
        label: option.label,
        checked: noteSort.current === option.value,
        dividerBefore: option.dividerBefore,
        run: () => noteSort.choose(option.value),
      })),
    };
  }

  function showAddMenu(spaceId: string, folderId: string | null): void {
    const actions: MenuAction[] = [
      { label: "New page", icon: "compose", run: () => void createNote(folderId) },
      { label: "New base", icon: "table", run: () => void createNote(folderId, undefined, "base") },
      { label: "New folder", icon: "folder-plus", run: () => askNewFolder(spaceId, folderId) },
    ];
    if (findReadme(workspace.items.notes, folderId) === undefined) {
      actions.push({ label: "Add README", icon: "note", run: () => void createNote(folderId, "README") });
    }
    sheet = { kind: "actions", label: "New", scope: { spaceId, needs: "edit" }, actions };
  }

  function showSpaceOptions(accountId: string, space: SpaceSummary): void {
    sheet = { kind: "space-options", accountId, spaceId: space.id };
  }

  let creatingNote = $state(false);

  async function createNote(folderId: string | null, title?: string, kind?: NoteKind): Promise<void> {
    if (creatingNote) return;
    const expectedSpaceId = workspace.active?.space.id;
    creatingNote = true;
    try {
      const created = await workspace.items.createNote(folderId, title, kind);
      if (
        created !== undefined &&
        pane.kind === "contents" &&
        pane.folderId === folderId &&
        workspace.active?.space.id === expectedSpaceId
      ) {
        pane = { kind: "note", noteId: created.id, folderId };
      }
    } finally {
      creatingNote = false;
    }
  }

  function askNewFolder(spaceId: string, parentId: string | null): void {
    askName({
      title: "New folder",
      label: "Folder name",
      confirm: "Create folder",
      scope: { spaceId, needs: "edit" },
      submit: (name) => {
        if (workspace.active?.space.id !== spaceId || !canEdit) return;
        void workspace.items.createFolder(parentId, name);
      },
    });
  }

  function parentOf(item: TreeItem): string | null {
    const { folders, notes } = workspace.items;
    const found = item.kind === "note" ? notes.find((n) => n.id === item.id) : folders.find((f) => f.id === item.id);
    return found?.parentId ?? null;
  }

  function moveActions(item: TreeItem, spaceName: string): MenuAction[] {
    const folders = workspace.items.folders;
    const byId = new Map(folders.map((folder) => [folder.id, folder.name]));
    const currentParent = parentOf(item);
    const targets = folders
      .filter((folder) => folder.id !== currentParent)
      .filter((folder) => item.kind === "note" || !isDescendant(folders, folder.id, item.id))
      .map((folder) => ({
        id: folder.id,
        path: ancestorsOf(folders, folder.id)
          .map((id) => byId.get(id) ?? "")
          .join(" / "),
      }))
      .sort((left, right) => left.path.localeCompare(right.path));
    const actions: MenuAction[] = targets.map((target) => ({
      id: `folder:${target.id}`,
      label: target.path,
      icon: "folder",
      run: () => void workspace.items.move(item, target.id),
    }));
    if (currentParent !== null) {
      actions.unshift({
        id: "root",
        label: `Top of ${spaceName}`,
        icon: "spaces",
        run: () => void workspace.items.move(item, null),
      });
    }
    return actions;
  }

  async function deleteWithUndo(item: TreeItem, label: string): Promise<void> {
    const deletedFolderParent = item.kind === "folder" ? parentOf(item) : null;
    const epoch = undoToast.capture();
    const deleted = await workspace.items.remove(item);
    if (!deleted) return;
    if (item.kind === "folder" && pane.kind === "contents" && pane.folderId === item.id) {
      pane = { kind: "contents", folderId: deletedFolderParent };
    }
    const restore = () => void workspace.items.restore(item).catch((err: unknown) => workspace.reportError(err));
    undoToast.show(`Moved "${label}" to Trash`, restore, epoch);
  }

  function showItemOptions(active: ActiveSpace, item: TreeItem, name: string, icon: string | null): void {
    const spaceId = active.space.id;
    const actions: MenuAction[] = [];
    if (item.kind === "folder") {
      actions.push({
        label: "Rename",
        icon: "rename",
        run: () =>
          askName({
            title: "Rename folder",
            label: "Folder name",
            confirm: "Rename",
            initial: name,
            scope: { spaceId, needs: "edit" },
            submit: (next) => {
              if (workspace.active?.space.id !== spaceId || !canEdit) return;
              void workspace.items.renameFolder(item.id, next);
            },
          }),
      });
    }
    actions.push({ label: "Change icon…", icon: "shapes", run: () => (iconTarget = { item, current: icon }) });
    const moves = moveActions(item, active.space.name);
    if (moves.length > 0) {
      actions.push({
        label: "Move to…",
        icon: "folder",
        run: () =>
          (sheet = { kind: "actions", label: `Move ${name} to`, scope: { spaceId, needs: "edit" }, actions: moves }),
      });
    }
    actions.push({ label: "Delete", icon: "trash", destructive: true, run: () => void deleteWithUndo(item, name) });
    sheet = { kind: "actions", label: name, scope: { spaceId, needs: "edit" }, actions };
  }

  function openSpaceDialog(active: ActiveSpace, action: SpaceAction): void {
    spaceDialog = { accountId: active.entry.accountId, spaceId: active.space.id, action };
  }

  const toSpaces = {
    to: "Spaces",
    onclick: () => {
      showTrash = false;
      undoToast.clear();
      pane = { kind: "spaces" };
    },
  };

  function openSettingsModal(next: SettingsModal): void {
    searchTarget = undefined;
    showTrash = false;
    spaceDialog = undefined;
    sheet = undefined;
    iconTarget = undefined;
    settingsModal = next;
  }

  function dismissBanner(): void {
    workspace.clearError();
    catalog.clearError();
  }
</script>

<div
  class="mobile"
  style:--keyboard-inset="{keyboardInset}px"
  style:--toast-clearance={undoToast.current !== undefined ? "68px" : "0px"}
>
  {#snippet stateBanner()}
    {#if view.kind !== "spaces"}
      {@const { active } = view}
      {@const banner = spaceBannerFor(active.space)}
      {#if banner !== undefined}
        <SpaceStateBanner {banner} space={active.space} onreview={() => openSpaceDialog(active, "refused")} />
      {/if}
    {/if}
  {/snippet}

  <div class="workspace-shell" inert={settingsModal !== undefined}>
    {#if view.kind === "spaces"}
      <MobileSpaces
        catalog={catalog.entries}
        loading={catalog.loading}
        {openNotes}
        {bridge}
        refreshVersion={homeVersion}
        onenter={enterSpace}
        onopenrecent={(accountId, spaceId, noteId) => void openRecentPage(accountId, spaceId, noteId)}
        oncreatespace={askNewSpace}
        onspaceoptions={showSpaceOptions}
        onaccounts={() => openSettingsModal({ kind: "accounts" })}
        onsettings={() => openSettingsModal({ kind: "app-settings" })}
        onerror={(error) => workspace.reportError(error)}
      />
    {:else if view.kind === "locked"}
      {@const { active } = view}
      <MobileBar back={toSpaces} />
      <UnlockSpacesGate
        account={active.entry.account}
        spaceName={active.space.name}
        onunlock={async (password) => {
          const unlocked = await workspace.spaces.unlock(active.entry.accountId, password);
          if (unlocked) void openNotes.flushAll();
          return unlocked;
        }}
      />
    {:else if view.kind === "contents"}
      {@const { active, folder } = view}
      <MobileSpaceContents
        accountId={active.entry.accountId}
        space={active.space}
        folders={workspace.items.folders}
        notes={workspace.items.notes}
        {folder}
        {openNotes}
        {bridge}
        {tasksVersion}
        sort={noteSort.current}
        {canEdit}
        back={folder === undefined ? toSpaces : backTo(active, folder.parentId)}
        notice={stateBanner}
        onopenfolder={(folderId) => (pane = { kind: "contents", folderId })}
        onopennote={(noteId) => openNoteInPane(noteId, folder?.id ?? null)}
        onopenadd={() => showAddMenu(active.space.id, folder?.id ?? null)}
        onopensort={() => showSortMenu(active.space.id)}
        onmoveitem={(item, targetParentId) => void workspace.items.move(item, targetParentId)}
        onitemoptions={(item, name, icon) => showItemOptions(active, item, name, icon)}
        oneditspace={spaceCapabilities(active.space).canManageSpace ? () => openSpaceDialog(active, "edit") : undefined}
        onoptions={folder === undefined
          ? hasSpaceActions(active.space)
            ? () => showSpaceOptions(active.entry.accountId, active.space)
            : undefined
          : canEdit
            ? () => showItemOptions(active, { kind: "folder", id: folder.id }, folder.name, folder.icon)
            : undefined}
        onsearch={() => (searchTarget = { spaceId: active.space.id })}
        onsearchscoped={() =>
          (searchTarget = {
            spaceId: active.space.id,
            folder: folder !== undefined ? { id: folder.id, name: folder.name } : undefined,
            scopeName: folder?.name ?? active.space.name,
          })}
        trashCount={workspace.items.trash.length}
        ontrash={() => {
          undoToast.clear();
          showTrash = true;
        }}
        onerror={(error) => workspace.reportError(error)}
      />
    {:else}
      {@const { active, note } = view}
      {#key `${active.entry.accountId}:${active.space.id}:${note.id}:${workspace.spaces.revisionOf(active.space.id)}`}
        <MobileNote
          notes={openNotes}
          {bridge}
          commentsBridge={bridge.comments}
          accountId={active.entry.accountId}
          space={active.space}
          folders={workspace.items.folders}
          spaceNotes={workspace.items.notes}
          {note}
          {canEdit}
          canComment={spaceCapabilities(active.space).canComment}
          {commentsVersion}
          {covered}
          back={backTo(active, note.parentId)}
          notice={stateBanner}
          onpickicon={() => (iconTarget = { item: { kind: "note", id: note.id }, current: note.icon })}
          onversions={() => {
            undoToast.clear();
            showVersions = true;
          }}
          ontitle={(noteId, title) => workspace.items.showLiveTitle(noteId, title)}
          onerror={(error) => workspace.reportError(error)}
          pendingAnchor={pendingAnchor?.noteId === note.id ? pendingAnchor : undefined}
          onanchorconsumed={(seq) => {
            if (pendingAnchor?.seq === seq) pendingAnchor = undefined;
          }}
          onopennote={(noteId, anchor) => {
            const linked = workspace.items.notes.find((candidate) => candidate.id === noteId);
            if (linked !== undefined) openNoteInPane(noteId, linked.parentId, anchor);
          }}
          oncreatepage={async () => (await workspace.items.addNote(note.parentId))?.id}
        />
      {/key}
    {/if}

    {#if searchTarget !== undefined && workspace.active?.space.id === searchTarget.spaceId}
      {@const target = searchTarget}
      <SearchPanel
        bind:this={searchPanel}
        layout="mobile"
        placeholder={target.scopeName !== undefined ? `Search pages in ${target.scopeName}…` : undefined}
        emptySpaceText={target.folder !== undefined ? `No pages in ${target.folder.name} yet` : undefined}
        search={(query) => spaceSearch.search(target.spaceId, query, target.folder?.id)}
        onopen={(noteId) => {
          searchTarget = undefined;
          openNoteInPane(noteId, pane.kind === "contents" ? pane.folderId : null);
        }}
        onclose={() => (searchTarget = undefined)}
      />
    {/if}

    {#if catalog.error !== undefined || workspace.actionError !== undefined}
      <div class="banner" role="alert">
        <span>{workspace.actionError ?? catalog.error}</span>
        <button type="button" class="inline-action" onclick={dismissBanner}>Dismiss</button>
      </div>
    {:else if workspace.spaces.vanished !== undefined}
      <div class="banner notice" role="status">
        <span>You no longer have access to “{workspace.spaces.vanished}” — it was deleted or you were removed.</span>
        <button type="button" class="inline-action" onclick={() => workspace.spaces.dismissVanished()}>Dismiss</button>
      </div>
    {:else if connectionAlert !== undefined}
      <div class="banner connection-banner" class:offline={connectionAlert.severity === "offline"} role="status">
        <span>{connectionAlert.message}</span>
        {#if connectionAlert.showAccounts}
          <button
            type="button"
            class="inline-action"
            onclick={() =>
              openSettingsModal({
                kind: "accounts",
                initial: { kind: "account", accountId: connectionAlert.accountId },
              })}
          >
            Account settings
          </button>
        {/if}
        <button type="button" class="inline-action" onclick={() => connectionAlerts.dismiss()}>Dismiss</button>
      </div>
    {/if}
    {#if sheet?.kind === "actions"}
      <ActionSheet label={sheet.label} actions={sheet.actions} onclose={() => (sheet = undefined)} />
    {:else if spaceSheetView !== undefined}
      <ActionSheet label={spaceSheetView.label} actions={spaceSheetView.actions} onclose={() => (sheet = undefined)} />
    {:else if sheet?.kind === "name"}
      {@const request = sheet}
      {#key request}
        <NameSheet
          title={request.title}
          label={request.label}
          confirm={request.confirm}
          initial={request.initial}
          onsubmit={request.submit}
          onclose={() => (sheet = undefined)}
        />
      {/key}
    {/if}

    {#if dialogTarget !== undefined}
      {@const { entry, space, action } = dialogTarget}
      {@const close = () => (spaceDialog = undefined)}
      {#if action === "edit"}
        <EditSpaceDialog
          layout="mobile"
          {space}
          onsave={(change) => void workspace.spaces.updateLook(entry.accountId, space.id, change)}
          onclose={close}
        />
      {:else if action === "share"}
        <ShareSpaceDialog
          {bridge}
          account={entry.account}
          {space}
          onupdate={(changes) => workspace.spaces.updateMembers(entry.accountId, space.id, changes)}
          onleave={() => (spaceDialog = { accountId: entry.accountId, spaceId: space.id, action: "leave" })}
          onclose={close}
        />
      {:else if action === "leave"}
        <LeaveSpaceDialog
          {bridge}
          {space}
          onleave={() => workspace.spaces.leave(entry.accountId, space.id)}
          onhandover={(toUsername) => workspace.spaces.handOver(entry.accountId, space.id, toUsername)}
          onclose={close}
        />
      {:else if action === "delete"}
        <DeleteSpaceDialog
          {space}
          ondelete={() => workspace.spaces.remove(entry.accountId, space.id)}
          onclose={close}
        />
      {:else}
        <RefusedEditsDialog
          {bridge}
          {space}
          noteTitles={space.id === workspace.active?.space.id
            ? new Map(workspace.items.notes.map((note) => [note.id, note.title]))
            : undefined}
          ondrop={(noteId) => workspace.spaces.dropRefusedEdits(entry.accountId, space.id, noteId)}
          onclose={close}
        />
      {/if}
    {/if}

    {#if iconTarget !== undefined}
      {@const target = iconTarget}
      <IconPicker
        layout="mobile"
        kind={target.item.kind}
        current={target.current}
        onchoose={(icon) => void workspace.items.setIcon(target.item, icon)}
        onclose={() => (iconTarget = undefined)}
      />
    {/if}

    {#if showVersions && view.kind === "note"}
      {@const { active, note } = view}
      {@const targetPage = { accountId: active.entry.accountId, spaceId: active.space.id, noteId: note.id }}
      {#key `${targetPage.accountId}:${targetPage.spaceId}:${targetPage.noteId}`}
        <VersionHistory
          layout="mobile"
          {bridge}
          page={targetPage}
          title={note.title}
          {canEdit}
          connection={active.entry.connection}
          serverName={active.entry.account.serverName}
          flush={() => openNotes.flushNote(targetPage.accountId, targetPage.spaceId, targetPage.noteId)}
          pageTitle={(noteId) =>
            noteDisplayTitle(workspace.items.notes.find((each) => each.id === noteId)?.title ?? "")}
          onrestored={(undo) => {
            if (
              !showVersions ||
              view.kind !== "note" ||
              view.active.entry.accountId !== targetPage.accountId ||
              view.active.space.id !== targetPage.spaceId ||
              view.note.id !== targetPage.noteId
            ) {
              return;
            }
            const restoredPage = {
              accountId: view.active.entry.accountId,
              spaceId: view.active.space.id,
              noteId: view.note.id,
            };
            showVersions = false;
            undoToast.show(
              "Version restored",
              () => void undo().catch((err: unknown) => workspace.reportError(err)),
              undefined,
              restoredPage,
            );
          }}
          onclose={() => (showVersions = false)}
        />
      {/key}
    {/if}

    {#if showTrash && view.kind !== "spaces" && view.kind !== "locked"}
      {@const active = view.active}
      <TrashPanel
        layout="mobile"
        spaceName={active.space.name}
        items={workspace.items.trash}
        canEdit={spaceCapabilities(active.space).canEdit}
        onrestore={(item) => workspace.items.restore(item)}
        onerase={(item) => workspace.items.erase(item)}
        onempty={() => workspace.items.emptyTrash()}
        onclose={() => (showTrash = false)}
      />
    {/if}

    {#if undoToast.current !== undefined}
      <div class="undo-toast" role="status" aria-live="polite">
        <span class="undo-text">{undoToast.current.message}</span>
        <button type="button" class="undo-btn" onclick={() => undoToast.undo()}>Undo</button>
        <button type="button" class="undo-close" aria-label="Dismiss" onclick={() => undoToast.clear()}>
          <Icon name="close" />
        </button>
      </div>
    {/if}
  </div>

  {#if settingsModal?.kind === "accounts"}
    <MobileSettings
      {bridge}
      catalog={catalog.entries}
      initial={settingsModal.initial}
      {onadd}
      {onaccountschange}
      onclose={() => (settingsModal = undefined)}
    />
  {:else if settingsModal?.kind === "app-settings"}
    <AppSettingsDialog layout="mobile" onclose={() => (settingsModal = undefined)} />
  {/if}
</div>

<style>
  .mobile {
    display: flex;
    flex-direction: column;
    height: calc(100dvh - var(--keyboard-inset));
    overflow: hidden;
    background: var(--bg);
  }

  .workspace-shell {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  .banner {
    position: fixed;
    top: calc(env(safe-area-inset-top) + 56px);
    right: max(16px, env(safe-area-inset-right));
    left: max(16px, env(safe-area-inset-left));
    z-index: 60;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px 6px 14px;
    font-size: 1.4rem;
    color: var(--ember-on-tint);
    background: var(--ember-tint);
    border-radius: 12px;
    box-shadow: var(--dialog-shadow);
  }

  .banner.connection-banner {
    z-index: 30;
  }

  .banner.notice {
    color: var(--tx);
    background: var(--bg-3);
  }

  .banner.offline {
    color: var(--tx);
    background: var(--bg-3);
  }

  .banner span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .undo-toast {
    position: fixed;
    right: max(16px, env(safe-area-inset-right));
    bottom: calc(max(10px, env(safe-area-inset-bottom)) + 74px);
    left: max(16px, env(safe-area-inset-left));
    z-index: 40;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px 6px 14px;
    font-size: 1.35rem;
    color: var(--tx);
    background: var(--bg-3);
    border-radius: 12px;
  }

  .undo-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .undo-btn {
    min-height: 36px;
    padding: 0 12px;
    font-size: 1.35rem;
    font-weight: 600;
    color: var(--accent-text);
    background: var(--accent-tint);
    border-radius: 8px;
    flex: none;
  }

  .undo-close {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    color: var(--tx-3);
    background: transparent;
    border-radius: 8px;
    flex: none;
  }
</style>

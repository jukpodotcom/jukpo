<!-- Mobile single-pane workspace: a Spaces → Folders and Notes → Note stack over the shared workspace controller. -->
<script lang="ts">
  import { onMount } from "svelte";
  import {
    CLOSE_FLUSH_BUDGET_MS,
    type Account,
    type AccountCatalog,
    type Bridge,
    type FolderSummary,
    type NoteSummary,
    type SpaceSummary,
    type TreeItem,
  } from "../../bridge";
  import { createCatalogStore } from "../catalog.svelte";
  import { createConnectionAlerts } from "../connection-alerts.svelte";
  import { createNoteSortPreference } from "../note-sort-preference.svelte";
  import { createOpenNotes } from "../open-notes";
  import { createSpaceSearch } from "../space-search";
  import { ancestorsOf, findReadme, isDescendant, noteSortOptions } from "../tree";
  import { createUndoToast } from "../undo-toast.svelte";
  import { createWorkspaceController, type ActiveSpace } from "../workspace.svelte";
  import AccountsDialog from "./AccountsDialog.svelte";
  import ActionSheet from "./ActionSheet.svelte";
  import type { MenuAction } from "./ContextMenu.svelte";
  import EditSpaceDialog from "./EditSpaceDialog.svelte";
  import Icon from "./Icon.svelte";
  import IconPicker from "./IconPicker.svelte";
  import MobileNote from "./MobileNote.svelte";
  import MobileSpaceContents from "./MobileSpaceContents.svelte";
  import MobileSpaces from "./MobileSpaces.svelte";
  import NameSheet from "./NameSheet.svelte";
  import SearchPanel from "./SearchPanel.svelte";
  import TrashPanel from "./TrashPanel.svelte";

  let {
    bridge,
    accounts,
    onadd,
    onaccountschange,
  }: {
    bridge: Bridge;
    accounts: readonly Account[];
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
    | { kind: "contents"; active: ActiveSpace; folder: FolderSummary | undefined }
    | { kind: "note"; active: ActiveSpace; note: NoteSummary };

  type Sheet =
    | { kind: "actions"; label: string; actions: MenuAction[] }
    | { kind: "name"; title: string; label: string; confirm: string; initial?: string; submit: (name: string) => void };

  // svelte-ignore state_referenced_locally
  const catalog = createCatalogStore(bridge);
  // svelte-ignore state_referenced_locally
  const workspace = createWorkspaceController(bridge, catalog);
  // svelte-ignore state_referenced_locally
  const openNotes = createOpenNotes(bridge.workspace, (error) => workspace.reportError(error));
  // svelte-ignore state_referenced_locally
  const spaceSearch = createSpaceSearch(bridge.workspace, openNotes);
  const noteSort = createNoteSortPreference();

  let pane = $state.raw<Pane>({ kind: "spaces" });
  let sheet = $state.raw<Sheet | undefined>(undefined);
  let lookTarget = $state.raw<{ accountId: string; space: SpaceSummary } | undefined>(undefined);
  let iconTarget = $state.raw<{ item: TreeItem; current: string | null } | undefined>(undefined);
  let showAccounts = $state(false);
  let showTrash = $state(false);
  const undoToast = createUndoToast();
  let searchTarget = $state.raw<
    { spaceId: string; folder?: { id: string; name: string }; scopeName?: string } | undefined
  >(undefined);
  let searchPanel = $state<SearchPanel | undefined>(undefined);
  let homeVersion = $state(0);
  let tasksVersion = $state(0);
  let navSeq = 0;
  let keyboardInset = $state(0);

  const view = $derived.by((): View => {
    const active = workspace.active;
    if (pane.kind === "spaces" || active === undefined) return { kind: "spaces" };
    if (pane.kind === "note") {
      const noteId = pane.noteId;
      const note = workspace.items.notes.find((candidate) => candidate.id === noteId);
      if (note !== undefined) return { kind: "note", active, note };
    }
    return { kind: "contents", active, folder: folderById(pane.folderId) };
  });

  const connectionAlerts = createConnectionAlerts(
    () => catalog.entries,
    () => (view.kind === "spaces" ? catalog.entries : workspace.active !== undefined ? [workspace.active.entry] : []),
  );
  const connectionAlert = $derived(connectionAlerts.current);

  const canEdit = $derived(
    view.kind !== "spaces" && (view.active.space.role === "owner" || view.active.space.role === "editor"),
  );

  onMount(() => {
    void catalog.refresh();
    const unsubscribe = bridge.onWorkspaceEvent((event) => {
      if (event.kind === "catalog-changed") {
        void catalog.refresh();
      } else if (event.kind === "space-changed") {
        homeVersion++;
        if (workspace.active?.space.id === event.spaceId) {
          tasksVersion++;
          void workspace.spaces.reload(event.spaceId);
          spaceSearch.refreshIfIdle(searchPanel);
        }
      } else {
        openNotes.applyRemoteUpdate(event.spaceId, event.noteId, event.update);
        homeVersion++;
        if (workspace.active?.space.id === event.spaceId) {
          tasksVersion++;
        }
      }
    });
    const unregister = bridge.onBeforeClose(() => openNotes.flushAll({ retryBudgetMs: CLOSE_FLUSH_BUDGET_MS }));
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
      onclick: () => (pane = { kind: "contents", folderId: folder?.id ?? null }),
    };
  }

  function openNoteInPane(noteId: string, fallbackFolderId: string | null): void {
    const target = workspace.items.notes.find((candidate) => candidate.id === noteId);
    pane = { kind: "note", noteId, folderId: target !== undefined ? target.parentId : fallbackFolderId };
  }

  function enterSpace(accountId: string, spaceId: string): void {
    navSeq++;
    searchTarget = undefined;
    showTrash = false;
    undoToast.clear();
    workspace.spaces.enter(accountId, spaceId);
    pane = { kind: "contents", folderId: null };
  }

  async function openRecentPage(accountId: string, spaceId: string, noteId: string): Promise<void> {
    const seq = ++navSeq;
    searchTarget = undefined;
    showTrash = false;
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
          searchTarget = undefined;
          showTrash = false;
          undoToast.clear();
          pane = { kind: "contents", folderId: null };
        }
      },
    });
  }

  function showSortMenu(): void {
    sheet = {
      kind: "actions",
      label: "Sort pages",
      actions: noteSortOptions.map((option) => ({
        label: option.label,
        checked: noteSort.current === option.value,
        dividerBefore: option.dividerBefore,
        run: () => noteSort.choose(option.value),
      })),
    };
  }

  function showAddMenu(folderId: string | null): void {
    const actions: MenuAction[] = [
      { label: "New page", icon: "compose", run: () => void createNote(folderId) },
      { label: "New folder", icon: "folder-plus", run: () => askNewFolder(folderId) },
    ];
    if (findReadme(workspace.items.notes, folderId) === undefined) {
      actions.push({ label: "Add README", icon: "note", run: () => void createNote(folderId, "README") });
    }
    sheet = { kind: "actions", label: "New", actions };
  }

  function showSpaceOptions(accountId: string, space: SpaceSummary): void {
    sheet = {
      kind: "actions",
      label: space.name,
      actions: [{ label: "Edit space…", icon: "shapes", run: () => (lookTarget = { accountId, space }) }],
    };
  }

  let creatingNote = $state(false);

  async function createNote(folderId: string | null, title?: string): Promise<void> {
    if (creatingNote) return;
    const expectedSpaceId = workspace.active?.space.id;
    creatingNote = true;
    try {
      const created = await workspace.items.createNote(folderId, title);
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

  function askNewFolder(parentId: string | null): void {
    askName({
      title: "New folder",
      label: "Folder name",
      confirm: "Create folder",
      submit: (name) => void workspace.items.createFolder(parentId, name),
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
      label: target.path,
      icon: "folder",
      run: () => void workspace.items.move(item, target.id),
    }));
    if (currentParent !== null) {
      actions.unshift({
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
    undoToast.show(item, label, epoch);
  }

  function showItemOptions(active: ActiveSpace, item: TreeItem, name: string, icon: string | null): void {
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
            submit: (next) => void workspace.items.renameFolder(item.id, next),
          }),
      });
    }
    actions.push({ label: "Change icon…", icon: "shapes", run: () => (iconTarget = { item, current: icon }) });
    const moves = moveActions(item, active.space.name);
    if (moves.length > 0) {
      actions.push({
        label: "Move to…",
        icon: "folder",
        run: () => (sheet = { kind: "actions", label: `Move ${name} to`, actions: moves }),
      });
    }
    actions.push({ label: "Delete", icon: "trash", destructive: true, run: () => void deleteWithUndo(item, name) });
    sheet = { kind: "actions", label: name, actions };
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
      onaccounts={() => (showAccounts = true)}
      onerror={(error) => workspace.reportError(error)}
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
      back={folder === undefined
        ? {
            to: "Spaces",
            onclick: () => {
              showTrash = false;
              undoToast.clear();
              pane = { kind: "spaces" };
            },
          }
        : backTo(active, folder.parentId)}
      onopenfolder={(folderId) => (pane = { kind: "contents", folderId })}
      onopennote={(noteId) => openNoteInPane(noteId, folder?.id ?? null)}
      onopenadd={() => showAddMenu(folder?.id ?? null)}
      onopensort={showSortMenu}
      onmoveitem={(item, targetParentId) => void workspace.items.move(item, targetParentId)}
      onitemoptions={(item, name, icon) => showItemOptions(active, item, name, icon)}
      oneditspace={active.space.role === "owner"
        ? () => (lookTarget = { accountId: active.entry.accountId, space: active.space })
        : undefined}
      onoptions={folder === undefined
        ? active.space.role === "owner"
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
    {#key `${active.entry.accountId}:${active.space.id}:${note.id}`}
      <MobileNote
        notes={openNotes}
        {bridge}
        accountId={active.entry.accountId}
        space={active.space}
        folders={workspace.items.folders}
        spaceNotes={workspace.items.notes}
        {note}
        {canEdit}
        back={backTo(active, note.parentId)}
        onpickicon={() => (iconTarget = { item: { kind: "note", id: note.id }, current: note.icon })}
        ontitle={(noteId, title) => workspace.items.showLiveTitle(noteId, title)}
        onerror={(error) => workspace.reportError(error)}
        onopennote={(noteId) => {
          const linked = workspace.items.notes.find((candidate) => candidate.id === noteId);
          if (linked !== undefined) pane = { kind: "note", noteId, folderId: linked.parentId };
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
  {:else if connectionAlert !== undefined}
    <div class="banner connection-banner" class:offline={connectionAlert.severity === "offline"} role="status">
      <span>{connectionAlert.message}</span>
      {#if connectionAlert.showAccounts}
        <button type="button" class="inline-action" onclick={() => (showAccounts = true)}>Accounts</button>
      {/if}
      <button type="button" class="inline-action" onclick={() => connectionAlerts.dismiss()}>Dismiss</button>
    </div>
  {/if}
  {#if sheet?.kind === "actions"}
    <ActionSheet label={sheet.label} actions={sheet.actions} onclose={() => (sheet = undefined)} />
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

  {#if lookTarget !== undefined}
    {@const target = lookTarget}
    <EditSpaceDialog
      layout="mobile"
      space={target.space}
      onsave={(change) => void workspace.spaces.updateLook(target.accountId, target.space.id, change)}
      onclose={() => (lookTarget = undefined)}
    />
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

  {#if showTrash && workspace.active !== undefined}
    {@const active = workspace.active}
    <TrashPanel
      layout="mobile"
      spaceName={active.space.name}
      items={workspace.items.trash}
      canEdit={active.space.role === "owner" || active.space.role === "editor"}
      onrestore={(item) => workspace.items.restore(item)}
      onerase={(item) => workspace.items.erase(item)}
      onempty={() => workspace.items.emptyTrash()}
      onclose={() => (showTrash = false)}
    />
  {/if}

  {#if undoToast.current !== undefined}
    {@const toast = undoToast.current}
    <div class="undo-toast" role="status" aria-live="polite">
      <span class="undo-text">Moved "{toast.label}" to Trash</span>
      <button
        type="button"
        class="undo-btn"
        onclick={() => {
          const item = undoToast.take();
          if (item !== undefined) {
            void workspace.items.restore(item).catch((err: unknown) => workspace.reportError(err));
          }
        }}
      >
        Undo
      </button>
      <button type="button" class="undo-close" aria-label="Dismiss" onclick={() => undoToast.clear()}>
        <Icon name="close" />
      </button>
    </div>
  {/if}

  {#if showAccounts}
    <AccountsDialog
      layout="mobile"
      {bridge}
      {accounts}
      onadd={() => {
        showAccounts = false;
        onadd();
      }}
      {onaccountschange}
      onclose={() => (showAccounts = false)}
    />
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
    font-size: 14px;
    color: var(--ember-on-tint);
    background: var(--ember-tint);
    border-radius: 12px;
    box-shadow: var(--dialog-shadow);
  }

  .banner.connection-banner {
    z-index: 30;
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
    font-size: 13.5px;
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
    font-size: 13.5px;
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

<!-- Desktop workspace shell framing the floating note sheet beside SpaceRail and Sidebar. -->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import { CLOSE_FLUSH_BUDGET_MS, type Account, type Bridge, type SpaceSummary, type TreeItem } from "../../bridge";
  import { createCatalogStore } from "../catalog.svelte";
  import { createConnectionAlerts } from "../connection-alerts.svelte";
  import { createOpenNotes } from "../open-notes";
  import { createSpaceSearch } from "../space-search";
  import { createUndoToast } from "../undo-toast.svelte";
  import { canSplitPane, type PaneId } from "../split-layout";
  import { ancestorsOf, noteDisplayTitle } from "../tree";
  import { createWorkspaceController } from "../workspace.svelte";
  import { tooltip } from "../tooltip.svelte";
  import AccountsDialog from "./AccountsDialog.svelte";
  import { desktopShortcut, type DesktopShortcut } from "./desktop-shortcuts";
  import DropPreview from "./DropPreview.svelte";
  import EditSpaceDialog from "./EditSpaceDialog.svelte";
  import FloatingAlert from "./FloatingAlert.svelte";
  import HomeOverview from "./HomeOverview.svelte";
  import Icon from "./Icon.svelte";
  import IconPicker from "./IconPicker.svelte";
  import NoteEditor from "./NoteEditor.svelte";
  import PageIconButton from "./PageIconButton.svelte";
  import PagePath, { type PathCrumb } from "./PagePath.svelte";
  import { createOverviewNav } from "./overview-nav.svelte";
  import { createPaneDrop } from "./pane-drop.svelte";
  import SearchPanel from "./SearchPanel.svelte";
  import Sidebar from "./Sidebar.svelte";
  import SpaceOverview from "./SpaceOverview.svelte";
  import SpaceRail from "./SpaceRail.svelte";
  import SplitPanes, { type PaneSlot } from "./SplitPanes.svelte";
  import TabBar from "./TabBar.svelte";
  import Tooltip from "./Tooltip.svelte";
  import TrashPanel from "./TrashPanel.svelte";
  import UndoToast from "./UndoToast.svelte";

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

  // svelte-ignore state_referenced_locally
  const catalog = createCatalogStore(bridge);
  // svelte-ignore state_referenced_locally
  const workspace = createWorkspaceController(bridge, catalog);
  // svelte-ignore state_referenced_locally
  const openNotes = createOpenNotes(bridge.notes, (error) => workspace.reportError(error));
  // svelte-ignore state_referenced_locally
  const spaceSearch = createSpaceSearch(bridge.index, openNotes);

  let lookTarget = $state.raw<{ accountId: string; space: SpaceSummary } | undefined>(undefined);
  let iconTarget = $state.raw<{ item: TreeItem; current: string | null; at: { x: number; y: number } } | undefined>(
    undefined,
  );
  let showAccounts = $state(false);
  let showSearch = $state(false);
  let showTrash = $state(false);
  let searchFolderId = $state<string | undefined>(undefined);
  const undoToast = createUndoToast();
  let tasksVersion = $state(0);
  let homeVersion = $state(0);
  let searchPanel = $state<SearchPanel>();
  let paneEditors = $state<Partial<Record<PaneId, NoteEditor>>>({});
  const nav = createOverviewNav(workspace);
  const drop = createPaneDrop(workspace.tabs, () => nav.close());

  const modKey = document.documentElement.dataset.platform === "mac" ? "⌘" : "Ctrl+";

  function activeEditor(): NoteEditor | undefined {
    return paneEditors[workspace.tabs.activePaneId];
  }

  $effect(() => () => {
    undoToast.clear();
  });

  async function deleteWithUndo(item: TreeItem): Promise<void> {
    const label =
      item.kind === "folder"
        ? (workspace.items.folders.find((f) => f.id === item.id)?.name ?? "Folder")
        : noteDisplayTitle(workspace.items.notes.find((n) => n.id === item.id)?.title ?? "");
    const epoch = undoToast.capture();
    const deleted = await workspace.items.remove(item);
    if (!deleted) return;
    undoToast.show(item, label, epoch);
  }

  function toggleSplitAndFocus(): void {
    const wasSplit = workspace.tabs.isSplit;
    const survivingPane = document.getElementById(`split-pane-${workspace.tabs.activePaneId}`);
    const keepFocus =
      wasSplit &&
      !nav.isOpen &&
      document.activeElement instanceof HTMLElement &&
      survivingPane?.contains(document.activeElement) === true &&
      document.activeElement.closest(".note-sheet") !== null;
    nav.close();
    workspace.tabs.toggleSplit();
    if (!keepFocus) void tick().then(() => activeEditor()?.focusBody());
  }

  const activeSpaceId = $derived(workspace.active?.space.id);
  const connectionAlerts = createConnectionAlerts(
    () => catalog.entries,
    () => (workspace.active !== undefined ? [workspace.active.entry] : []),
  );
  const covered = $derived(
    showAccounts || showSearch || showTrash || lookTarget !== undefined || iconTarget !== undefined,
  );

  // Search, Trash, and the Undo toast belong to one Space, so they close when another Space, or none, becomes active.
  $effect(() => {
    void activeSpaceId;
    showSearch = false;
    showTrash = false;
    searchFolderId = undefined;
    undoToast.clear();
  });

  const flatSpaces = $derived(
    catalog.entries.flatMap((entry) => entry.spaces.map((space) => ({ accountId: entry.accountId, space }))),
  );

  onMount(() => {
    void catalog.refresh().then(() => {
      workspace.spaces.ensureInitial();
    });
    const unsubscribe = bridge.onWorkspaceEvent((event) => {
      if (event.kind === "catalog-changed") {
        void catalog.refresh().then(() => {
          workspace.spaces.ensureInitial();
        });
      } else if (event.kind === "space-changed") {
        homeVersion++;
        if (workspace.active?.space.id === event.spaceId) {
          void workspace.spaces.reload(event.spaceId);
          tasksVersion++;
          spaceSearch.refreshIfIdle(searchPanel);
        }
      } else {
        openNotes.applyRemoteUpdate(event.spaceId, event.noteId, event.update);
        homeVersion++;
        if (workspace.active?.space.id === event.spaceId) tasksVersion++;
      }
    });
    const unregister = bridge.onBeforeClose(() => openNotes.flushAll({ retryBudgetMs: CLOSE_FLUSH_BUDGET_MS }));
    return () => {
      unsubscribe();
      unregister();
      void openNotes.dispose();
    };
  });

  function noteInfo(noteId: string): { title: string; icon: string | null } {
    const found = workspace.items.notes.find((note) => note.id === noteId);
    return {
      title: noteDisplayTitle(found?.title ?? ""),
      icon: found?.icon ?? null,
    };
  }

  // The Space, then each Folder above `parentId`, as path steps that open their overviews.
  function pathTo(space: SpaceSummary, parentId: string | null): PathCrumb[] {
    const spaceCrumb: PathCrumb = { id: space.id, name: space.name, onopen: () => nav.show({ kind: "space" }) };
    if (parentId === null) return [spaceCrumb];
    const byId = new Map(workspace.items.folders.map((folder) => [folder.id, folder.name]));
    const folderCrumbs = ancestorsOf(workspace.items.folders, parentId).flatMap((id): PathCrumb[] => {
      const name = byId.get(id);
      return name === undefined ? [] : [{ id, name, onopen: () => nav.show({ kind: "folder", folderId: id }) }];
    });
    return [spaceCrumb, ...folderCrumbs];
  }

  function dismissBanner(): void {
    workspace.clearError();
    catalog.clearError();
  }

  async function createNoteAndShow(parentId: string | null, title?: string): Promise<void> {
    const created = await nav.createPage(parentId, title);
    if (created !== undefined && title !== undefined) {
      void tick().then(() => activeEditor()?.focusBody());
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (covered) return;
    const shortcut = desktopShortcut(event);
    if (shortcut !== undefined && runShortcut(shortcut)) event.preventDefault();
  }

  // Runs a shortcut that applies to the workspace as it stands, and says whether it did.
  function runShortcut(shortcut: DesktopShortcut): boolean {
    if (shortcut.kind === "enter-space") {
      const target = flatSpaces[shortcut.index];
      if (target === undefined) return false;
      nav.close();
      void workspace.spaces.enter(target.accountId, target.space.id);
      return true;
    }
    if ((shortcut.kind === "dismiss" || shortcut.kind === "close") && nav.current?.kind === "home") {
      nav.close();
      return true;
    }
    if (workspace.active === undefined) return false;
    const hasNotes = workspace.items.notes.length > 0;
    switch (shortcut.kind) {
      case "search":
        nav.close();
        searchFolderId = undefined;
        showSearch = true;
        return true;
      case "toggle-split":
        if (!hasNotes) return false;
        toggleSplitAndFocus();
        return true;
      case "back":
        nav.back();
        return true;
      case "forward":
        if (workspace.history.canForward) {
          nav.close();
          workspace.history.forward();
        }
        return true;
      case "toggle-sidebar":
        workspace.sidebar.open = !workspace.sidebar.open;
        return true;
      case "new-tab":
        if (!hasNotes) return false;
        nav.close();
        workspace.tabs.add();
        return true;
      case "close":
        if (nav.isOpen) {
          nav.close();
          return true;
        }
        if (!hasNotes) return false;
        nav.cancelPending();
        workspace.tabs.close(workspace.tabs.strip.active);
        return true;
      case "dismiss":
        return false;
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#snippet alertBanner()}
  <FloatingAlert
    error={workspace.actionError ?? catalog.error}
    ondismisserror={dismissBanner}
    connection={connectionAlerts}
    onaccounts={() => (showAccounts = true)}
  />
{/snippet}

{#snippet homeOverview()}
  <HomeOverview
    catalog={catalog.entries}
    {openNotes}
    {bridge}
    refreshVersion={homeVersion}
    onopenspace={(accountId, spaceId) => {
      void nav.openSpace(accountId, spaceId);
    }}
    onopenpage={(accountId, spaceId, noteId, mode) => {
      void nav.openPage(accountId, spaceId, noteId, mode);
    }}
    onerror={(error) => workspace.reportError(error)}
  />
{/snippet}

<div class="app" class:sidebar-hidden={!workspace.sidebar.open}>
  <SpaceRail
    catalog={catalog.entries}
    activeAccountId={workspace.active?.entry.accountId}
    activeSpaceId={workspace.active?.space.id}
    homeActive={nav.current?.kind === "home"}
    onhome={() => nav.show({ kind: "home" })}
    onenter={(accountId, spaceId) => {
      nav.close();
      void workspace.spaces.enter(accountId, spaceId);
    }}
    oncreatespace={(accountId, name) => {
      nav.close();
      void workspace.spaces.create(accountId, name);
    }}
    oneditspace={(accountId, space) => (lookTarget = { accountId, space })}
    onaccounts={() => (showAccounts = true)}
  />

  {#if workspace.active !== undefined && workspace.sidebar.open}
    {@const active = workspace.active}
    {#key `${active.entry.accountId}:${active.space.id}`}
      <Sidebar
        account={active.entry.account}
        connection={active.entry.connection}
        space={active.space}
        width={workspace.sidebar.width}
        folders={workspace.items.folders}
        notes={workspace.items.notes}
        openNoteId={nav.isOpen ? undefined : workspace.tabs.openNoteId}
        openFolderId={nav.folder?.id}
        overviewOpen={nav.current?.kind === "space" || nav.current?.kind === "folder"}
        collapsedFolders={workspace.folders.collapsed}
        ontogglefolder={(folderId) => workspace.folders.toggleCollapsed(folderId)}
        onexpandfolder={(folderId) => workspace.folders.expand(folderId)}
        onresize={(px) => workspace.sidebar.resize(px)}
        onhide={() => (workspace.sidebar.open = false)}
        onoverview={() => nav.show({ kind: "space" })}
        onopenfolder={(folderId) => nav.show({ kind: "folder", folderId })}
        onopen={(noteId, mode) => {
          nav.close();
          workspace.tabs.open(noteId, mode);
        }}
        oncreatenote={(parentId) => {
          void createNoteAndShow(parentId);
        }}
        oncreatefolder={(parentId, name) => workspace.items.createFolder(parentId, name)}
        onrenamefolder={(folderId, name) => void workspace.items.renameFolder(folderId, name)}
        onpickicon={(item, current, at) => (iconTarget = { item, current, at })}
        onmove={(item, parentId) => void workspace.items.move(item, parentId)}
        ondelete={(item) => void deleteWithUndo(item)}
        trashCount={workspace.items.trash.length}
        ontrash={() => {
          undoToast.clear();
          showTrash = true;
        }}
        onsplitnote={canSplitPane(workspace.tabs.layout, workspace.tabs.activePaneId)
          ? (noteId, edge) => {
              nav.close();
              workspace.tabs.splitWithNote(noteId, workspace.tabs.activePaneId, edge);
            }
          : undefined}
        ondragnote={(noteId) => drop.dragNote(noteId)}
        oneditspace={() => (lookTarget = { accountId: active.entry.accountId, space: active.space })}
        onaccounts={() => (showAccounts = true)}
        onsearch={() => {
          nav.close();
          searchFolderId = undefined;
          showSearch = true;
        }}
      />
    {/key}
  {/if}

  <main class="workspace">
    {#if workspace.active !== undefined}
      {@const active = workspace.active}
      {@const canEdit = active.space.role === "owner" || active.space.role === "editor"}
      {@const hasNotes = workspace.items.notes.length > 0}

      {#snippet paneContent(paneId: PaneId, pathLabel: string)}
        {@const paneNote = workspace.tabs.openNoteFor(paneId)}
        {@const isActivePane = workspace.tabs.activePaneId === paneId}
        <PagePath
          label={pathLabel}
          history={{
            canBack: workspace.history.canBackFor(paneId),
            canForward: workspace.history.canForwardFor(paneId),
            onback: () => {
              nav.close();
              workspace.history.back(paneId);
            },
            onforward: () => {
              nav.close();
              workspace.history.forward(paneId);
            },
          }}
          crumbs={paneNote === undefined ? [] : pathTo(active.space, paneNote.parentId)}
          current={paneNote === undefined ? undefined : noteDisplayTitle(paneNote.title)}
        />

        {#if paneNote !== undefined}
          <div class="note-surface">
            <article class="note-sheet">
              {#key `${active.entry.accountId}:${active.space.id}:${paneNote.id}`}
                <NoteEditor
                  bind:this={paneEditors[paneId]}
                  active={isActivePane && !nav.isOpen}
                  {covered}
                  notes={openNotes}
                  {bridge}
                  accountId={active.entry.accountId}
                  spaceId={active.space.id}
                  noteId={paneNote.id}
                  spaceNotes={workspace.items.notes}
                  spaceFolders={workspace.items.folders}
                  {canEdit}
                  ontitle={(noteId, title) => workspace.items.showLiveTitle(noteId, title, `pane-${paneId}`)}
                  onerror={(error) => workspace.reportError(error)}
                  onopen={(noteId, mode) => workspace.tabs.open(noteId, mode, paneId)}
                  oncreatepage={async () => (await workspace.items.addNote(paneNote.parentId))?.id}
                >
                  {#snippet leading()}
                    <PageIconButton
                      icon={paneNote.icon}
                      onpick={canEdit
                        ? (at) => (iconTarget = { item: { kind: "note", id: paneNote.id }, current: paneNote.icon, at })
                        : undefined}
                    />
                  {/snippet}
                </NoteEditor>
              {/key}
            </article>
          </div>
        {:else}
          <div class="nothing">
            {#if !hasNotes}
              <p>Nothing in {active.space.name} yet.</p>
              {#if canEdit}
                <button type="button" class="new-note-btn" onclick={() => void workspace.items.createNote(null)}>
                  <Icon name="compose" />
                  <span>New page</span>
                </button>
              {/if}
            {:else}
              <p>Pick a page from the sidebar, or start a new one.</p>
              {#if canEdit}
                <button
                  type="button"
                  class="new-note-btn"
                  onclick={() => {
                    workspace.tabs.focusPane(paneId);
                    void workspace.items.createNote(null);
                  }}
                >
                  <Icon name="compose" />
                  <span>New page</span>
                </button>
              {/if}
            {/if}
          </div>
        {/if}
      {/snippet}

      {#snippet splitPane({ pane, label, split, active: isActivePane, isTopLeft, isTopRight }: PaneSlot)}
        {@const preview = drop.previewFor(pane.id)}
        <div class="top window-drag">
          {#if isTopLeft && !workspace.sidebar.open}
            <button
              type="button"
              class="show"
              aria-label="Show sidebar"
              {@attach tooltip({ label: "Show sidebar", keys: `${modKey}B`, side: "bottom" })}
              onclick={() => (workspace.sidebar.open = true)}
            >
              <Icon name="sidebar" />
            </button>
          {/if}
          {#if hasNotes}
            <TabBar
              paneId={pane.id}
              paneLabel={label}
              tabs={pane.strip}
              {noteInfo}
              activePane={isActivePane}
              {split}
              draggingTab={drop.draggingTab}
              draggingNoteId={drop.draggingNoteId}
              ondragtab={(tab) => drop.dragTab(tab)}
              onselect={(index) => {
                nav.close();
                workspace.tabs.select(index, pane.id);
              }}
              onclose={(index) => {
                nav.cancelPending();
                workspace.tabs.close(index, pane.id);
              }}
              oncloseothers={(index) => {
                nav.close();
                workspace.tabs.closeOthers(index, pane.id);
              }}
              onadd={() => {
                nav.close();
                workspace.tabs.add(pane.id);
              }}
              onmove={(fromIndex, toGap) => workspace.tabs.move(fromIndex, toGap, pane.id)}
              onmoveacross={split
                ? (fromPaneId, fromIndex, toGap) => workspace.tabs.moveAcross(fromPaneId, fromIndex, pane.id, toGap)
                : undefined}
              ondropnote={(noteId, toGap) => {
                drop.clear();
                nav.close();
                workspace.tabs.insertNote(noteId, pane.id, toGap);
              }}
              onsplit={canSplitPane(workspace.tabs.layout, pane.id)
                ? (index, edge) => workspace.tabs.splitWithTab(pane.id, index, pane.id, edge)
                : undefined}
              ontogglesplit={!split || isTopRight ? toggleSplitAndFocus : undefined}
            />
          {/if}
        </div>
        <div
          class="sheet"
          class:joined={hasNotes && pane.strip.active === 0 && (!isTopLeft || workspace.sidebar.open)}
          role="presentation"
          {@attach drop.target(pane.id)}
        >
          {#if isTopLeft}{@render alertBanner()}{/if}
          {@render paneContent(pane.id, split ? `Page path (${label})` : "Page path")}
          {#if preview !== undefined}<DropPreview {preview} />{/if}
        </div>
      {/snippet}

      {#if !nav.isOpen}
        <SplitPanes tabs={workspace.tabs} hasPages={hasNotes} pane={splitPane} />
      {:else}
        {@const overviewPaneId = workspace.tabs.activePaneId}
        <div class="top window-drag">
          {#if !workspace.sidebar.open}
            <button
              type="button"
              class="show"
              aria-label="Show sidebar"
              {@attach tooltip({ label: "Show sidebar", keys: `${modKey}B`, side: "bottom" })}
              onclick={() => (workspace.sidebar.open = true)}
            >
              <Icon name="sidebar" />
            </button>
          {/if}
          {#if hasNotes}
            <TabBar
              paneId={overviewPaneId}
              tabs={workspace.tabs.strip}
              {noteInfo}
              inactive={true}
              split={workspace.tabs.isSplit}
              draggingTab={drop.draggingTab}
              draggingNoteId={drop.draggingNoteId}
              ondragtab={(tab) => drop.dragTab(tab)}
              onselect={(index) => {
                nav.close();
                workspace.tabs.select(index, overviewPaneId);
              }}
              onclose={(index) => {
                if (index === workspace.tabs.strip.active) nav.close();
                else nav.cancelPending();
                workspace.tabs.close(index, overviewPaneId);
              }}
              oncloseothers={(index) => {
                nav.close();
                workspace.tabs.closeOthers(index, overviewPaneId);
              }}
              onadd={() => {
                nav.close();
                workspace.tabs.add(overviewPaneId);
              }}
              onmove={(fromIndex, toGap) => workspace.tabs.move(fromIndex, toGap, overviewPaneId)}
              ondropnote={(noteId, toGap) => {
                drop.clear();
                nav.close();
                workspace.tabs.insertNote(noteId, overviewPaneId, toGap);
              }}
              onsplit={canSplitPane(workspace.tabs.layout, overviewPaneId)
                ? (index, edge) => {
                    nav.close();
                    workspace.tabs.splitWithTab(overviewPaneId, index, overviewPaneId, edge);
                  }
                : undefined}
              ontogglesplit={toggleSplitAndFocus}
            />
          {/if}
        </div>

        {@const overviewDrop = drop.previewFor(overviewPaneId)}
        <div class="sheet" role="presentation" {@attach drop.target(overviewPaneId)}>
          {@render alertBanner()}
          {#if overviewDrop !== undefined}<DropPreview preview={overviewDrop} />{/if}

          <PagePath
            label="Page path"
            history={{
              canBack: workspace.history.canBack || workspace.tabs.openNote !== undefined,
              canForward: workspace.history.canForward,
              onback: () => nav.back(),
              onforward: () => {
                nav.close();
                workspace.history.forward();
              },
            }}
            crumbs={nav.folder === undefined ? [] : pathTo(active.space, nav.folder.parentId)}
            current={nav.current?.kind === "home" ? "Home" : (nav.folder?.name ?? active.space.name)}
          />

          <div class="note-surface">
            <div class="note-sheet">
              {#if nav.current?.kind === "home"}
                {@render homeOverview()}
              {:else}
                <SpaceOverview
                  accountId={active.entry.accountId}
                  account={active.entry.account}
                  space={active.space}
                  folder={nav.folder}
                  folders={workspace.items.folders}
                  notes={workspace.items.notes}
                  {openNotes}
                  {bridge}
                  {canEdit}
                  {tasksVersion}
                  onopen={(noteId, mode) => {
                    nav.close();
                    workspace.tabs.open(noteId, mode);
                  }}
                  onopenfolder={(folderId) => nav.show({ kind: "folder", folderId })}
                  oncreatenote={(parentId, title) => {
                    void createNoteAndShow(parentId, title);
                  }}
                  oncreatefolder={(parentId, name) => workspace.items.createFolder(parentId, name)}
                  onsearch={() => {
                    searchFolderId = nav.folder?.id;
                    nav.close();
                    showSearch = true;
                  }}
                  oneditspace={() => (lookTarget = { accountId: active.entry.accountId, space: active.space })}
                  onerror={(error) => workspace.reportError(error)}
                />
              {/if}
            </div>
          </div>
        </div>
      {/if}
    {:else if nav.current?.kind === "home"}
      <div class="top window-drag"></div>
      <div class="sheet">
        {@render alertBanner()}
        <PagePath label="Page path" current="Home" />
        <div class="note-surface">
          <div class="note-sheet">
            {@render homeOverview()}
          </div>
        </div>
      </div>
    {:else}
      <div class="top window-drag"></div>
      <div class="sheet">
        <div class="nothing" role="status" aria-live="polite">
          <p>{catalog.loading ? "Loading your spaces…" : "Create a space from the left rail to get started."}</p>
        </div>
      </div>
    {/if}
  </main>
</div>

{#if showSearch && workspace.active !== undefined}
  {@const spaceId = workspace.active.space.id}
  {@const scopedFolder =
    searchFolderId !== undefined ? workspace.items.folders.find((f) => f.id === searchFolderId) : undefined}
  <SearchPanel
    bind:this={searchPanel}
    placeholder={scopedFolder !== undefined ? `Search pages in ${scopedFolder.name}…` : "Search pages…"}
    emptySpaceText={scopedFolder !== undefined ? "No pages in this folder yet" : "No pages in this space yet"}
    search={(query) => spaceSearch.search(spaceId, query, scopedFolder?.id)}
    onopen={(noteId, mode) => {
      showSearch = false;
      searchFolderId = undefined;
      nav.close();
      workspace.tabs.open(noteId, mode);
      void tick().then(() => activeEditor()?.focusBody());
    }}
    onclose={() => {
      showSearch = false;
      searchFolderId = undefined;
    }}
  />
{/if}

{#if lookTarget !== undefined}
  <EditSpaceDialog
    space={lookTarget.space}
    onsave={(change) => {
      if (lookTarget !== undefined) {
        void workspace.spaces.updateLook(lookTarget.accountId, lookTarget.space.id, change);
      }
    }}
    onclose={() => (lookTarget = undefined)}
  />
{/if}

{#if iconTarget !== undefined}
  <IconPicker
    kind={iconTarget.item.kind}
    current={iconTarget.current}
    at={iconTarget.at}
    onchoose={(icon) => {
      if (iconTarget !== undefined) {
        void workspace.items.setIcon({ kind: iconTarget.item.kind, id: iconTarget.item.id }, icon);
      }
    }}
    onclose={() => (iconTarget = undefined)}
  />
{/if}

{#if showTrash && workspace.active !== undefined}
  {@const active = workspace.active}
  <TrashPanel
    layout="desktop"
    spaceName={active.space.name}
    items={workspace.items.trash}
    canEdit={active.space.role === "owner" || active.space.role === "editor"}
    onrestore={(item) => workspace.items.restore(item)}
    onerase={(item) => workspace.items.erase(item)}
    onempty={() => workspace.items.emptyTrash()}
    onclose={() => (showTrash = false)}
  />
{/if}

<UndoToast
  toast={undoToast}
  onrestore={(item) => void workspace.items.restore(item).catch((err: unknown) => workspace.reportError(err))}
/>

{#if showAccounts}
  <AccountsDialog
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

<Tooltip />

<style>
  .app {
    display: grid;
    grid-template-columns: var(--space-rail) auto minmax(0, 1fr);
    width: 100vw;
    height: 100dvh;
    overflow: hidden;
    background: var(--bg-2);
  }

  .app.sidebar-hidden {
    grid-template-columns: var(--space-rail) minmax(0, 1fr);
  }

  .workspace {
    grid-column: -2 / -1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    padding: 0 8px 8px 0;
  }

  .sidebar-hidden .workspace {
    padding-left: 8px;
  }

  .top {
    display: flex;
    align-items: flex-end;
    gap: 4px;
    min-width: 0;
    min-height: var(--tab-row);
  }

  :global(:root[data-platform="mac"]) .sidebar-hidden .top {
    padding-left: 28px;
  }

  .show {
    display: grid;
    place-items: center;
    margin-bottom: 3px;
    padding: 4px;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .show:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .sheet {
    position: relative;
    container: sheet / inline-size;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    background: var(--bg);
    border-radius: 10px;
  }

  .sheet.joined {
    border-top-left-radius: 0;
  }

  .note-surface {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 16px 64px 40px;
  }

  /* A narrow pane gives most of its margins to the Note, so the text and the find bar keep room; the left one still
     holds the Note's icon. */
  @container sheet (max-width: 560px) {
    .note-surface {
      padding-inline: 56px 20px;
    }
  }

  @container sheet (max-width: 420px) {
    .note-surface {
      padding-inline: 28px 14px;
    }
  }

  .note-sheet {
    max-width: 680px;
    margin: 0 auto;
  }

  .nothing {
    display: flex;
    flex-direction: column;
    gap: 14px;
    align-items: center;
    margin: auto;
    padding: 24px;
    color: var(--tx-3);
    text-align: center;
  }

  .nothing p {
    margin: 0;
    font-size: 13px;
  }

  .new-note-btn {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 6px 12px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--tx-2);
    background: var(--bg-2);
    border-radius: 6px;
  }

  .new-note-btn:hover {
    color: var(--tx);
    background: var(--bg-3);
  }
</style>

<!-- Desktop workspace shell framing the floating note sheet beside SpaceRail and Sidebar. -->
<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { CLOSE_FLUSH_BUDGET_MS, type Account, type Bridge, type SpaceSummary, type TreeItem } from "../../bridge";
  import { createCatalogStore } from "../catalog.svelte";
  import { createConnectionAlerts } from "../connection-alerts.svelte";
  import { createOpenNotes } from "../open-notes";
  import { createSpaceSearch } from "../space-search";
  import {
    canSplitPane,
    computeLayoutGeometry,
    dropZoneAt,
    SPLIT_DEFAULT_RATIO,
    SPLIT_MAX_RATIO,
    SPLIT_MIN_RATIO,
    type DividerRect,
    type DropZone,
    type PaneId,
  } from "../split-layout";
  import type { OpenMode } from "../tabs";
  import { ancestorsOf, noteDisplayTitle } from "../tree";
  import { createWorkspaceController } from "../workspace.svelte";
  import { tooltip } from "../tooltip.svelte";
  import AccountsDialog from "./AccountsDialog.svelte";
  import EditSpaceDialog from "./EditSpaceDialog.svelte";
  import HomeOverview from "./HomeOverview.svelte";
  import Icon from "./Icon.svelte";
  import IconPicker from "./IconPicker.svelte";
  import NoteEditor from "./NoteEditor.svelte";
  import SearchPanel from "./SearchPanel.svelte";
  import Sidebar from "./Sidebar.svelte";
  import SpaceOverview from "./SpaceOverview.svelte";
  import SpaceRail from "./SpaceRail.svelte";
  import TabBar, { type DraggedTab } from "./TabBar.svelte";
  import Tooltip from "./Tooltip.svelte";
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

  // svelte-ignore state_referenced_locally
  const catalog = createCatalogStore(bridge);
  // svelte-ignore state_referenced_locally
  const workspace = createWorkspaceController(bridge, catalog);
  // svelte-ignore state_referenced_locally
  const openNotes = createOpenNotes(bridge.workspace, (error) => workspace.reportError(error));
  // svelte-ignore state_referenced_locally
  const spaceSearch = createSpaceSearch(bridge.workspace, openNotes);

  type OverviewTarget = { kind: "home" } | { kind: "space" } | { kind: "folder"; folderId: string };

  let lookTarget = $state.raw<{ accountId: string; space: SpaceSummary } | undefined>(undefined);
  let iconTarget = $state.raw<{ item: TreeItem; current: string | null; at: { x: number; y: number } } | undefined>(
    undefined,
  );
  let showAccounts = $state(false);
  let showSearch = $state(false);
  let showTrash = $state(false);
  let searchFolderId = $state<string | undefined>(undefined);
  let overview = $state.raw<OverviewTarget | undefined>(undefined);
  let undoToast = $state.raw<{ item: TreeItem; label: string } | undefined>(undefined);
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  let tasksVersion = $state(0);
  let homeVersion = $state(0);
  let searchPanel = $state<SearchPanel>();
  let paneEditors = $state<Partial<Record<PaneId, NoteEditor>>>({});
  let draggingTab = $state<DraggedTab | undefined>(undefined);
  let draggingNoteId = $state<string | undefined>(undefined);
  let dropPreview = $state<{ paneId: PaneId; zone: DropZone } | undefined>(undefined);
  let splitHost = $state<HTMLDivElement | null>(null);
  let stopSplitResize: (() => void) | undefined;
  let navSeq = 0;

  const tabMime = "application/x-jukpo-tab";
  const noteMime = "application/x-jukpo-note";
  const mac = document.documentElement.dataset.platform === "mac";
  const modKey = mac ? "⌘" : "Ctrl+";

  const dropLabels: Record<DropZone, string> = {
    left: "Split left",
    right: "Split right",
    top: "Split up",
    bottom: "Split down",
    center: "Open here",
  };

  function activeEditor(): NoteEditor | undefined {
    return paneEditors[workspace.tabs.activePaneId];
  }

  function clearDragState(): void {
    draggingTab = undefined;
    draggingNoteId = undefined;
    dropPreview = undefined;
  }

  $effect(() => () => {
    stopSplitResize?.();
    stopSplitResize = undefined;
    if (undoTimer !== undefined) clearTimeout(undoTimer);
  });

  function clearUndoToast(): void {
    if (undoTimer !== undefined) {
      clearTimeout(undoTimer);
      undoTimer = undefined;
    }
    undoToast = undefined;
  }

  async function deleteWithUndo(item: TreeItem): Promise<void> {
    const label =
      item.kind === "folder"
        ? (workspace.items.folders.find((f) => f.id === item.id)?.name ?? "Folder")
        : noteDisplayTitle(workspace.items.notes.find((n) => n.id === item.id)?.title ?? "");
    const deleted = await workspace.items.remove(item);
    if (!deleted) return;
    clearUndoToast();
    undoToast = { item, label };
    undoTimer = setTimeout(() => {
      undoToast = undefined;
      undoTimer = undefined;
    }, 6_000);
  }

  function startSplitResize(event: PointerEvent, divider: DividerRect): void {
    const host = splitHost;
    if (event.button !== 0 || host === null) return;
    event.preventDefault();
    stopSplitResize?.();
    const onMove = (moveEvent: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      if (divider.direction === "row") {
        const containerLeft = rect.left + (rect.width * divider.container.left) / 100;
        const containerWidth = (rect.width * divider.container.width) / 100;
        if (containerWidth <= 0) return;
        workspace.tabs.setSplitRatio(divider.splitId, (moveEvent.clientX - containerLeft) / containerWidth);
      } else {
        const containerTop = rect.top + (rect.height * divider.container.top) / 100;
        const containerHeight = (rect.height * divider.container.height) / 100;
        if (containerHeight <= 0) return;
        workspace.tabs.setSplitRatio(divider.splitId, (moveEvent.clientY - containerTop) / containerHeight);
      }
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      stopSplitResize = undefined;
    };
    stopSplitResize = stop;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  function handlePaneDragOver(event: DragEvent & { currentTarget: HTMLElement }, paneId: PaneId): void {
    const types = event.dataTransfer?.types;
    const isTab = types?.includes(tabMime) && draggingTab !== undefined;
    const isNote = types?.includes(noteMime) && draggingNoteId !== undefined;
    if (!isTab && !isNote) return;
    let zone = dropZoneAt(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY);
    if (zone !== "center" && !canSplitPane(workspace.tabs.layout, paneId)) {
      zone = "center";
    }
    if (isTab && draggingTab?.paneId === paneId && zone === "center") {
      if (dropPreview?.paneId === paneId) dropPreview = undefined;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    if (dropPreview?.paneId !== paneId || dropPreview.zone !== zone) {
      dropPreview = { paneId, zone };
    }
  }

  function handlePaneDrop(event: DragEvent & { currentTarget: HTMLElement }, paneId: PaneId, tabCount: number): void {
    const types = event.dataTransfer?.types;
    const isTab = types?.includes(tabMime) && draggingTab !== undefined;
    const isNote = types?.includes(noteMime) && draggingNoteId !== undefined;
    if (!isTab && !isNote) return;
    let zone = dropZoneAt(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY);
    if (zone !== "center" && !canSplitPane(workspace.tabs.layout, paneId)) {
      zone = "center";
    }
    event.preventDefault();
    event.stopPropagation();
    const tab = draggingTab;
    const noteId = draggingNoteId;
    clearDragState();
    setOverview(undefined);
    if (isTab && tab !== undefined) {
      if (zone === "center") {
        if (tab.paneId !== paneId) workspace.tabs.moveAcross(tab.paneId, tab.index, paneId, tabCount);
      } else {
        workspace.tabs.splitWithTab(tab.paneId, tab.index, paneId, zone);
      }
    } else if (isNote && noteId !== undefined) {
      if (zone === "center") {
        workspace.tabs.open(noteId, "current", paneId);
      } else {
        workspace.tabs.splitWithNote(noteId, paneId, zone);
      }
    }
  }

  function toggleSplitAndFocus(): void {
    const wasSplit = workspace.tabs.isSplit;
    const survivingPane = document.getElementById(`split-pane-${workspace.tabs.activePaneId}`);
    const keepFocus =
      wasSplit &&
      !showOverview &&
      document.activeElement instanceof HTMLElement &&
      survivingPane?.contains(document.activeElement) === true &&
      document.activeElement.closest(".note-sheet") !== null;
    setOverview(undefined);
    workspace.tabs.toggleSplit();
    if (!keepFocus) void tick().then(() => activeEditor()?.focusBody());
  }

  const activeSpaceId = $derived(workspace.active?.space.id);
  const connectionAlerts = createConnectionAlerts(
    () => catalog.entries,
    () => (workspace.active !== undefined ? [workspace.active.entry] : []),
  );
  const connectionAlert = $derived(connectionAlerts.current);
  const covered = $derived(
    showAccounts || showSearch || showTrash || lookTarget !== undefined || iconTarget !== undefined,
  );
  const activeOverviewFolder = $derived.by(() => {
    if (overview?.kind !== "folder") return undefined;
    const targetId = overview.folderId;
    return workspace.items.folders.find((folder) => folder.id === targetId);
  });
  const showOverview = $derived(overview !== undefined);

  // Search and Space/Folder overviews belong to one Space, so they reset when another Space, or none, becomes active;
  // Home is cross-Space and stays open across background catalog loads or sign-outs of another Account.
  $effect(() => {
    void activeSpaceId;
    showSearch = false;
    showTrash = false;
    searchFolderId = undefined;
    clearUndoToast();
    if (untrack(() => overview?.kind) !== "home") {
      overview = undefined;
    }
  });

  // If the folder currently shown in overview is deleted, fall back cleanly to the Space overview.
  $effect(() => {
    if (overview?.kind === "folder" && activeOverviewFolder === undefined) {
      overview = { kind: "space" };
    }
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

  function breadcrumbFor(parentId: string | null): { id: string; name: string }[] {
    if (parentId === null) return [];
    const byId = new Map(workspace.items.folders.map((folder) => [folder.id, folder.name]));
    return ancestorsOf(workspace.items.folders, parentId)
      .map((id) => {
        const name = byId.get(id);
        return name === undefined ? undefined : { id, name };
      })
      .filter((item): item is { id: string; name: string } => item !== undefined);
  }

  function dismissBanner(): void {
    workspace.clearError();
    catalog.clearError();
  }

  function setOverview(next: OverviewTarget | undefined): void {
    navSeq++;
    overview = next;
  }

  function cancelPendingNavigation(): void {
    navSeq++;
  }

  async function openSpaceCard(accountId: string, spaceId: string): Promise<void> {
    const seq = ++navSeq;
    if (workspace.active?.space.id !== spaceId || workspace.active?.entry.accountId !== accountId) {
      await workspace.spaces.enter(accountId, spaceId);
    }
    if (seq === navSeq && workspace.active?.space.id === spaceId) {
      overview = { kind: "space" };
    }
  }

  async function openRecentPage(accountId: string, spaceId: string, noteId: string, mode: OpenMode): Promise<void> {
    const seq = ++navSeq;
    if (workspace.active?.space.id !== spaceId || workspace.active?.entry.accountId !== accountId) {
      await workspace.spaces.enter(accountId, spaceId);
    }
    if (seq === navSeq && workspace.active?.space.id === spaceId) {
      overview = undefined;
      workspace.tabs.open(noteId, mode);
    }
  }

  async function createNoteAndShow(parentId: string | null, title?: string): Promise<void> {
    setOverview(undefined);
    const created = await workspace.items.createNote(parentId, title);
    overview = undefined;
    if (created !== undefined && title !== undefined) {
      void tick().then(() => activeEditor()?.focusBody());
    }
  }

  function stepBack(): void {
    cancelPendingNavigation();
    if (showOverview && workspace.tabs.openNote !== undefined) {
      overview = undefined;
      return;
    }
    if (workspace.history.canBack) {
      overview = undefined;
      workspace.history.back();
    }
  }

  // Cmd/Ctrl+[ and ] go Back and Forward even while writing, since no text field uses them; Alt+Left and Right move
  // the cursor by word in text, so they go Back and Forward only outside it.
  function historyStep(event: KeyboardEvent, inText: boolean): "back" | "forward" | undefined {
    const mod = event.metaKey || event.ctrlKey;
    if (event.shiftKey) return undefined;
    if (mod && !event.altKey && event.key === "[") return "back";
    if (mod && !event.altKey && event.key === "]") return "forward";
    if (inText || mod || !event.altKey) return undefined;
    if (event.key === "ArrowLeft") return "back";
    if (event.key === "ArrowRight") return "forward";
    return undefined;
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (covered) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target !== null && target.closest("dialog, [role='dialog']") !== null) return;
    // Search opens even while writing, as Cmd/Ctrl+K means nothing in a text field.
    const plainMod = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
    if (plainMod && event.key.toLowerCase() === "k" && workspace.active !== undefined) {
      event.preventDefault();
      setOverview(undefined);
      searchFolderId = undefined;
      showSearch = true;
      return;
    }
    if (plainMod && event.key === "\\" && workspace.active !== undefined && workspace.items.notes.length > 0) {
      event.preventDefault();
      toggleSplitAndFocus();
      return;
    }
    const inText =
      target !== null &&
      (target.isContentEditable ||
        target.closest("textarea, select") !== null ||
        (target instanceof HTMLInputElement &&
          !["checkbox", "radio", "button", "submit", "reset"].includes(target.type)));
    const step = historyStep(event, inText);
    if (step !== undefined && workspace.active !== undefined) {
      event.preventDefault();
      if (step === "back") {
        stepBack();
      } else if (step === "forward" && workspace.history.canForward) {
        setOverview(undefined);
        workspace.history.forward();
      }
      return;
    }
    if (inText) return;
    if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      if (overview?.kind === "home") {
        event.preventDefault();
        setOverview(undefined);
      }
      return;
    }
    const mod = event.metaKey || event.ctrlKey;
    if (!mod || event.altKey || event.shiftKey) return;

    if (event.key >= "1" && event.key <= "9") {
      const index = Number.parseInt(event.key, 10) - 1;
      const target = flatSpaces[index];
      if (target !== undefined) {
        event.preventDefault();
        setOverview(undefined);
        void workspace.spaces.enter(target.accountId, target.space.id);
      }
      return;
    }

    const lower = event.key.toLowerCase();
    if (lower === "w" && overview?.kind === "home") {
      event.preventDefault();
      setOverview(undefined);
      return;
    }

    if (workspace.active === undefined) return;

    if (lower === "b") {
      event.preventDefault();
      workspace.sidebar.open = !workspace.sidebar.open;
    } else if (lower === "t" && workspace.items.notes.length > 0) {
      event.preventDefault();
      setOverview(undefined);
      workspace.tabs.add();
    } else if (lower === "w") {
      if (showOverview) {
        event.preventDefault();
        setOverview(undefined);
      } else if (workspace.items.notes.length > 0) {
        event.preventDefault();
        cancelPendingNavigation();
        workspace.tabs.close(workspace.tabs.strip.active);
      }
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#snippet alertBanner()}
  {#if catalog.error !== undefined || workspace.actionError !== undefined}
    <div class="floating-alert" role="alert">
      <span>{workspace.actionError ?? catalog.error}</span>
      <button type="button" class="inline-action" onclick={dismissBanner}>Dismiss</button>
    </div>
  {:else if connectionAlert !== undefined}
    <div class="floating-alert" class:offline-alert={connectionAlert.severity === "offline"} role="status">
      <span>{connectionAlert.message}</span>
      <span class="alert-actions">
        {#if connectionAlert.showAccounts}
          <button type="button" class="inline-action" onclick={() => (showAccounts = true)}>Accounts</button>
        {/if}
        <button type="button" class="inline-action" onclick={() => connectionAlerts.dismiss()}> Dismiss </button>
      </span>
    </div>
  {/if}
{/snippet}

{#snippet homeOverview()}
  <HomeOverview
    catalog={catalog.entries}
    {openNotes}
    {bridge}
    refreshVersion={homeVersion}
    onopenspace={(accountId, spaceId) => {
      void openSpaceCard(accountId, spaceId);
    }}
    onopenpage={(accountId, spaceId, noteId, mode) => {
      void openRecentPage(accountId, spaceId, noteId, mode);
    }}
    onerror={(error) => workspace.reportError(error)}
  />
{/snippet}

<div class="app" class:sidebar-hidden={!workspace.sidebar.open}>
  <SpaceRail
    catalog={catalog.entries}
    activeAccountId={workspace.active?.entry.accountId}
    activeSpaceId={workspace.active?.space.id}
    homeActive={overview?.kind === "home"}
    onhome={() => setOverview({ kind: "home" })}
    onenter={(accountId, spaceId) => {
      setOverview(undefined);
      void workspace.spaces.enter(accountId, spaceId);
    }}
    oncreatespace={(accountId, name) => {
      setOverview(undefined);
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
        openNoteId={showOverview ? undefined : workspace.tabs.openNoteId}
        openFolderId={activeOverviewFolder?.id}
        overviewOpen={overview?.kind === "space" || overview?.kind === "folder"}
        collapsedFolders={workspace.folders.collapsed}
        ontogglefolder={(folderId) => workspace.folders.toggleCollapsed(folderId)}
        onexpandfolder={(folderId) => workspace.folders.expand(folderId)}
        onresize={(px) => workspace.sidebar.resize(px)}
        onhide={() => (workspace.sidebar.open = false)}
        onoverview={() => setOverview({ kind: "space" })}
        onopenfolder={(folderId) => setOverview({ kind: "folder", folderId })}
        onopen={(noteId, mode) => {
          setOverview(undefined);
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
          clearUndoToast();
          showTrash = true;
        }}
        onsplitnote={canSplitPane(workspace.tabs.layout, workspace.tabs.activePaneId)
          ? (noteId, edge) => {
              setOverview(undefined);
              workspace.tabs.splitWithNote(noteId, workspace.tabs.activePaneId, edge);
            }
          : undefined}
        ondragnote={(noteId) => {
          draggingNoteId = noteId;
          if (noteId === undefined) dropPreview = undefined;
        }}
        oneditspace={() => (lookTarget = { accountId: active.entry.accountId, space: active.space })}
        onaccounts={() => (showAccounts = true)}
        onsearch={() => {
          setOverview(undefined);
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
      {@const splitOpen = hasNotes && workspace.tabs.isSplit && !showOverview}

      {#snippet paneContent(paneId: PaneId, paneLabel: string)}
        {@const paneNote = workspace.tabs.openNoteFor(paneId)}
        {@const isActivePane = workspace.tabs.activePaneId === paneId}
        <nav class="crumb-row" aria-label={splitOpen ? `Page path (${paneLabel})` : "Page path"}>
          <div class="history">
            <button
              type="button"
              aria-label="Back"
              {@attach tooltip({ label: "Back", keys: `${modKey}[`, side: "bottom" })}
              disabled={!workspace.history.canBackFor(paneId)}
              onclick={() => {
                setOverview(undefined);
                workspace.history.back(paneId);
              }}
            >
              <Icon name="note" icon="chevron-left" />
            </button>
            <button
              type="button"
              aria-label="Forward"
              {@attach tooltip({ label: "Forward", keys: `${modKey}]`, side: "bottom" })}
              disabled={!workspace.history.canForwardFor(paneId)}
              onclick={() => {
                setOverview(undefined);
                workspace.history.forward(paneId);
              }}
            >
              <Icon name="note" icon="chevron-right" />
            </button>
          </div>
          {#if paneNote !== undefined}
            <button
              type="button"
              class="crumb crumb-btn"
              aria-label="Open {active.space.name} overview"
              onclick={() => setOverview({ kind: "space" })}
            >
              {active.space.name}
            </button>
            {#each breadcrumbFor(paneNote.parentId) as crumb (crumb.id)}
              <span class="crumb-sep" aria-hidden="true"><Icon name="chevron" /></span>
              <button
                type="button"
                class="crumb crumb-btn"
                aria-label="Open {crumb.name} overview"
                onclick={() => setOverview({ kind: "folder", folderId: crumb.id })}
              >
                {crumb.name}
              </button>
            {/each}
            <span class="crumb-sep" aria-hidden="true"><Icon name="chevron" /></span>
            <span class="crumb current">{noteDisplayTitle(paneNote.title)}</span>
          {/if}
        </nav>

        {#if paneNote !== undefined}
          <div class="note-surface">
            <article class="note-sheet">
              {#key `${active.entry.accountId}:${active.space.id}:${paneNote.id}`}
                <NoteEditor
                  bind:this={paneEditors[paneId]}
                  active={isActivePane && !showOverview}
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
                    {#if canEdit}
                      <button
                        type="button"
                        class="note-icon-btn"
                        aria-label="Change page icon"
                        {@attach tooltip("Change icon")}
                        onclick={(event) => {
                          const { left, bottom } = event.currentTarget.getBoundingClientRect();
                          iconTarget = {
                            item: { kind: "note", id: paneNote.id },
                            current: paneNote.icon,
                            at: { x: left, y: bottom + 6 },
                          };
                        }}
                      >
                        <Icon name="note" icon={paneNote.icon} />
                      </button>
                    {:else}
                      <span class="note-icon-static" aria-hidden="true">
                        <Icon name="note" icon={paneNote.icon} />
                      </span>
                    {/if}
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

      {#if !showOverview}
        {@const layout = workspace.tabs.layout}
        {@const geometry = computeLayoutGeometry(layout.root)}
        {@const visiblePanes = hasNotes
          ? geometry.panes
          : geometry.panes
              .filter((entry) => entry.pane.id === layout.activePaneId)
              .map((entry) => ({
                ...entry,
                rect: { left: 0, top: 0, width: 100, height: 100 },
                isTopLeft: true,
                isTopRight: true,
              }))}
        <div class="split-panes" bind:this={splitHost}>
          {#each visiblePanes as { pane, rect, isTopLeft, isTopRight }, paneIndex (pane.id)}
            {@const paneStrip = pane.strip}
            {@const isActivePane = !splitOpen || layout.activePaneId === pane.id}
            {@const paneLabel = `pane ${paneIndex + 1}`}
            {@const activeDrop = dropPreview?.paneId === pane.id ? dropPreview.zone : undefined}
            <div
              id="split-pane-{pane.id}"
              class="pane-col"
              class:active-pane={isActivePane}
              class:pad-left={splitOpen && rect.left > 0.01}
              class:pad-right={splitOpen && rect.left + rect.width < 99.99}
              class:pad-top={splitOpen && rect.top > 0.01}
              class:pad-bottom={splitOpen && rect.top + rect.height < 99.99}
              role={splitOpen ? "region" : undefined}
              aria-label={splitOpen ? `Pane ${paneIndex + 1}` : undefined}
              data-pane={splitOpen ? `pane-${paneIndex + 1}` : undefined}
              style:left="{rect.left}%"
              style:top="{rect.top}%"
              style:width="{rect.width}%"
              style:height="{rect.height}%"
              onpointerdown={() => {
                if (splitOpen) workspace.tabs.focusPane(pane.id);
              }}
              onfocusin={() => {
                if (splitOpen) workspace.tabs.focusPane(pane.id);
              }}
            >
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
                    {paneLabel}
                    tabs={paneStrip}
                    {noteInfo}
                    activePane={isActivePane}
                    split={splitOpen}
                    {draggingTab}
                    {draggingNoteId}
                    ondragtab={(tab) => {
                      draggingTab = tab;
                      if (tab === undefined) dropPreview = undefined;
                    }}
                    onselect={(index) => {
                      setOverview(undefined);
                      workspace.tabs.select(index, pane.id);
                    }}
                    onclose={(index) => {
                      cancelPendingNavigation();
                      workspace.tabs.close(index, pane.id);
                    }}
                    oncloseothers={(index) => {
                      setOverview(undefined);
                      workspace.tabs.closeOthers(index, pane.id);
                    }}
                    onadd={() => {
                      setOverview(undefined);
                      workspace.tabs.add(pane.id);
                    }}
                    onmove={(fromIndex, toGap) => workspace.tabs.move(fromIndex, toGap, pane.id)}
                    onmoveacross={splitOpen
                      ? (fromPaneId, fromIndex, toGap) =>
                          workspace.tabs.moveAcross(fromPaneId, fromIndex, pane.id, toGap)
                      : undefined}
                    ondropnote={(noteId, toGap) => {
                      clearDragState();
                      setOverview(undefined);
                      workspace.tabs.insertNote(noteId, pane.id, toGap);
                    }}
                    onsplit={canSplitPane(layout, pane.id)
                      ? (index, edge) => workspace.tabs.splitWithTab(pane.id, index, pane.id, edge)
                      : undefined}
                    ontogglesplit={!splitOpen || isTopRight ? toggleSplitAndFocus : undefined}
                  />
                {/if}
              </div>
              <div
                class="sheet"
                class:joined={hasNotes && paneStrip.active === 0 && (!isTopLeft || workspace.sidebar.open)}
                role="presentation"
                ondragovercapture={(event) => handlePaneDragOver(event, pane.id)}
                ondragleave={(event) => {
                  const into = event.relatedTarget;
                  if (!(into instanceof Node && event.currentTarget.contains(into))) {
                    if (dropPreview?.paneId === pane.id) dropPreview = undefined;
                  }
                }}
                ondropcapture={(event) => handlePaneDrop(event, pane.id, paneStrip.tabs.length)}
              >
                {#if isTopLeft}{@render alertBanner()}{/if}
                {@render paneContent(pane.id, paneLabel)}
                {#if activeDrop !== undefined}
                  <div class="split-drop-preview zone-{activeDrop}" aria-hidden="true">
                    <span>
                      {activeDrop === "center" && draggingTab !== undefined ? "Move here" : dropLabels[activeDrop]}
                    </span>
                  </div>
                {/if}
              </div>
            </div>
          {/each}
          {#each splitOpen ? geometry.dividers : [] as div (div.splitId)}
            <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
            <div
              class="split-divider {div.direction}"
              role="separator"
              aria-label={div.direction === "row" ? "Resize split view" : "Resize vertical split"}
              aria-controls="split-pane-{div.firstPaneId}"
              aria-orientation={div.direction === "row" ? "vertical" : "horizontal"}
              aria-valuenow={Math.round(div.ratio * 100)}
              aria-valuemin={Math.round(SPLIT_MIN_RATIO * 100)}
              aria-valuemax={Math.round(SPLIT_MAX_RATIO * 100)}
              tabindex="0"
              style:left={div.direction === "row" ? `calc(${div.rect.left}% - 4px)` : `${div.rect.left}%`}
              style:top={div.direction === "column" ? `calc(${div.rect.top}% - 4px)` : `${div.rect.top}%`}
              style:width={div.direction === "row" ? "8px" : `${div.rect.width}%`}
              style:height={div.direction === "column" ? "8px" : `${div.rect.height}%`}
              onpointerdown={(event) => startSplitResize(event, div)}
              onkeydown={(event) => {
                const decKey = div.direction === "row" ? "ArrowLeft" : "ArrowUp";
                const incKey = div.direction === "row" ? "ArrowRight" : "ArrowDown";
                if (event.key === decKey) {
                  event.preventDefault();
                  workspace.tabs.setSplitRatio(div.splitId, div.ratio - 0.05);
                } else if (event.key === incKey) {
                  event.preventDefault();
                  workspace.tabs.setSplitRatio(div.splitId, div.ratio + 0.05);
                } else if (event.key === "Home") {
                  event.preventDefault();
                  workspace.tabs.setSplitRatio(div.splitId, SPLIT_MIN_RATIO);
                } else if (event.key === "End") {
                  event.preventDefault();
                  workspace.tabs.setSplitRatio(div.splitId, SPLIT_MAX_RATIO);
                }
              }}
              ondblclick={() => workspace.tabs.setSplitRatio(div.splitId, SPLIT_DEFAULT_RATIO)}
            ></div>
          {/each}
        </div>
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
              {draggingTab}
              {draggingNoteId}
              ondragtab={(tab) => {
                draggingTab = tab;
                if (tab === undefined) dropPreview = undefined;
              }}
              onselect={(index) => {
                setOverview(undefined);
                workspace.tabs.select(index, overviewPaneId);
              }}
              onclose={(index) => {
                if (index === workspace.tabs.strip.active) setOverview(undefined);
                else cancelPendingNavigation();
                workspace.tabs.close(index, overviewPaneId);
              }}
              oncloseothers={(index) => {
                setOverview(undefined);
                workspace.tabs.closeOthers(index, overviewPaneId);
              }}
              onadd={() => {
                setOverview(undefined);
                workspace.tabs.add(overviewPaneId);
              }}
              onmove={(fromIndex, toGap) => workspace.tabs.move(fromIndex, toGap, overviewPaneId)}
              ondropnote={(noteId, toGap) => {
                clearDragState();
                setOverview(undefined);
                workspace.tabs.insertNote(noteId, overviewPaneId, toGap);
              }}
              onsplit={canSplitPane(workspace.tabs.layout, overviewPaneId)
                ? (index, edge) => {
                    setOverview(undefined);
                    workspace.tabs.splitWithTab(overviewPaneId, index, overviewPaneId, edge);
                  }
                : undefined}
              ontogglesplit={toggleSplitAndFocus}
            />
          {/if}
        </div>

        {@const overviewDrop = dropPreview?.paneId === overviewPaneId ? dropPreview.zone : undefined}
        <div
          class="sheet"
          role="presentation"
          ondragovercapture={(event) => handlePaneDragOver(event, overviewPaneId)}
          ondragleave={(event) => {
            const into = event.relatedTarget;
            if (!(into instanceof Node && event.currentTarget.contains(into))) {
              if (dropPreview?.paneId === overviewPaneId) dropPreview = undefined;
            }
          }}
          ondropcapture={(event) => handlePaneDrop(event, overviewPaneId, workspace.tabs.strip.tabs.length)}
        >
          {@render alertBanner()}
          {#if overviewDrop !== undefined}
            <div class="split-drop-preview zone-{overviewDrop}" aria-hidden="true">
              <span>
                {overviewDrop === "center" && draggingTab !== undefined ? "Move here" : dropLabels[overviewDrop]}
              </span>
            </div>
          {/if}

          <nav class="crumb-row" aria-label="Page path">
            <div class="history">
              <button
                type="button"
                aria-label="Back"
                {@attach tooltip({ label: "Back", keys: `${modKey}[`, side: "bottom" })}
                disabled={!workspace.history.canBack && !(showOverview && workspace.tabs.openNote !== undefined)}
                onclick={stepBack}
              >
                <Icon name="note" icon="chevron-left" />
              </button>
              <button
                type="button"
                aria-label="Forward"
                {@attach tooltip({ label: "Forward", keys: `${modKey}]`, side: "bottom" })}
                disabled={!workspace.history.canForward}
                onclick={() => {
                  setOverview(undefined);
                  workspace.history.forward();
                }}
              >
                <Icon name="note" icon="chevron-right" />
              </button>
            </div>
            {#if overview?.kind === "home"}
              <span class="crumb current">Home</span>
            {:else if activeOverviewFolder !== undefined}
              <button
                type="button"
                class="crumb crumb-btn"
                aria-label="Open {active.space.name} overview"
                onclick={() => setOverview({ kind: "space" })}
              >
                {active.space.name}
              </button>
              {#each breadcrumbFor(activeOverviewFolder.parentId) as crumb (crumb.id)}
                <span class="crumb-sep" aria-hidden="true"><Icon name="chevron" /></span>
                <button
                  type="button"
                  class="crumb crumb-btn"
                  aria-label="Open {crumb.name} overview"
                  onclick={() => setOverview({ kind: "folder", folderId: crumb.id })}
                >
                  {crumb.name}
                </button>
              {/each}
              <span class="crumb-sep" aria-hidden="true"><Icon name="chevron" /></span>
              <span class="crumb current">{activeOverviewFolder.name}</span>
            {:else}
              <span class="crumb current">{active.space.name}</span>
            {/if}
          </nav>

          <div class="note-surface">
            <div class="note-sheet">
              {#if overview?.kind === "home"}
                {@render homeOverview()}
              {:else}
                <SpaceOverview
                  accountId={active.entry.accountId}
                  account={active.entry.account}
                  space={active.space}
                  folder={activeOverviewFolder}
                  folders={workspace.items.folders}
                  notes={workspace.items.notes}
                  {openNotes}
                  {bridge}
                  {canEdit}
                  {tasksVersion}
                  onopen={(noteId, mode) => {
                    setOverview(undefined);
                    workspace.tabs.open(noteId, mode);
                  }}
                  onopenfolder={(folderId) => setOverview({ kind: "folder", folderId })}
                  oncreatenote={(parentId, title) => {
                    void createNoteAndShow(parentId, title);
                  }}
                  oncreatefolder={(parentId, name) => workspace.items.createFolder(parentId, name)}
                  onsearch={() => {
                    searchFolderId = activeOverviewFolder?.id;
                    setOverview(undefined);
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
    {:else if overview?.kind === "home"}
      <div class="top window-drag"></div>
      <div class="sheet">
        {@render alertBanner()}
        <nav class="crumb-row" aria-label="Page path">
          <span class="crumb current">Home</span>
        </nav>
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
      setOverview(undefined);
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
    spaceName={active.space.name}
    items={workspace.items.trash}
    canEdit={active.space.role === "owner" || active.space.role === "editor"}
    onrestore={(item) => workspace.items.restore(item)}
    onerase={(item) => workspace.items.erase(item)}
    onempty={() => workspace.items.emptyTrash()}
    onclose={() => (showTrash = false)}
  />
{/if}

{#if undoToast !== undefined}
  {@const toast = undoToast}
  <div class="undo-toast" role="status" aria-live="polite">
    <span>Moved "{toast.label}" to Trash</span>
    <button
      type="button"
      class="undo-btn"
      onclick={() => {
        const { item } = toast;
        clearUndoToast();
        void workspace.items.restore(item).catch((err: unknown) => workspace.reportError(err));
      }}
    >
      Undo
    </button>
    <button type="button" class="undo-close" aria-label="Dismiss" onclick={clearUndoToast}>
      <Icon name="close" />
    </button>
  </div>
{/if}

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

  .split-panes {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
  }

  .pane-col {
    position: absolute;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  .pane-col.pad-left {
    padding-left: 4px;
  }

  .pane-col.pad-right {
    padding-right: 4px;
  }

  .pane-col.pad-top {
    padding-top: 4px;
  }

  .pane-col.pad-bottom {
    padding-bottom: 4px;
  }

  .split-divider {
    position: absolute;
    z-index: 3;
    outline: none;
  }

  .split-divider.row {
    cursor: col-resize;
  }

  .split-divider.column {
    cursor: row-resize;
  }

  .split-divider::after {
    content: "";
    position: absolute;
    background: transparent;
    border-radius: 2px;
    transition: background 120ms ease;
  }

  .split-divider.row::after {
    top: var(--tab-row);
    bottom: 8px;
    left: 3px;
    width: 2px;
  }

  .split-divider.column::after {
    right: 8px;
    left: 8px;
    top: 3px;
    height: 2px;
  }

  .split-divider:hover::after,
  .split-divider:focus-visible::after {
    background: var(--accent);
  }

  .split-drop-preview {
    position: absolute;
    z-index: 5;
    display: grid;
    place-items: center;
    pointer-events: none;
    font-size: 13px;
    font-weight: 600;
    color: var(--accent-text);
    background: color-mix(in srgb, var(--accent-tint) 75%, transparent);
    border: 2px dashed var(--accent);
    border-radius: 10px;
  }

  .split-drop-preview.zone-left {
    inset: 10px 50% 10px 10px;
  }

  .split-drop-preview.zone-right {
    inset: 10px 10px 10px 50%;
  }

  .split-drop-preview.zone-top {
    inset: 10px 10px 50% 10px;
  }

  .split-drop-preview.zone-bottom {
    inset: 50% 10px 10px 10px;
  }

  .split-drop-preview.zone-center {
    inset: 10px;
  }

  .floating-alert {
    position: absolute;
    inset: 12px 16px auto;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 10px;
    width: fit-content;
    max-width: 560px;
    margin-inline: auto;
    padding: 6px 8px 6px 12px;
    font-size: 13px;
    color: var(--ember-on-tint);
    background: var(--ember-tint);
    border-radius: 8px;
    box-shadow: var(--dialog-shadow);
  }

  .floating-alert.offline-alert {
    color: var(--tx);
    background: var(--bg-3);
    border: 1px solid var(--bg-4);
  }

  .floating-alert.offline-alert .inline-action:hover {
    background: var(--bg-4);
  }

  .undo-toast {
    position: fixed;
    bottom: 20px;
    left: 50%;
    z-index: 40;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px 8px 14px;
    font-size: 13px;
    color: var(--tx);
    background: var(--bg-3);
    border: 1px solid var(--bg-4);
    border-radius: 10px;
    box-shadow: var(--dialog-shadow);
  }

  .undo-btn {
    padding: 4px 10px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--accent-text);
    background: var(--accent-tint);
    border-radius: 6px;
  }

  .undo-btn:hover {
    filter: brightness(1.05);
  }

  .undo-close {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .undo-close:hover {
    color: var(--tx);
    background: var(--bg-4);
  }

  .alert-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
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

  .crumb-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 12px 18px 0;
    font-size: 12px;
    color: var(--tx-4);
    flex: none;
  }

  .history {
    display: flex;
    gap: 2px;
    margin: -4px 6px -4px -6px;
  }

  .history button {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .history button :global(svg) {
    width: 15px;
    height: 15px;
  }

  .history button:hover:not(:disabled) {
    color: var(--tx);
    background: var(--bg-2);
  }

  .history button:disabled {
    opacity: 0.35;
  }

  .crumb.current {
    color: var(--tx-2);
  }

  .crumb-btn {
    padding: 1px 5px;
    margin-inline: -5px;
    font: inherit;
    color: inherit;
    background: none;
    border-radius: 5px;
  }

  .crumb-btn:hover {
    color: var(--tx);
    background: var(--bg-2);
  }

  .crumb-sep {
    display: inline-flex;
    align-items: center;
    opacity: 0.6;
  }

  .crumb-sep :global(svg) {
    width: 12px;
    height: 12px;
  }

  .note-icon-btn,
  .note-icon-static {
    position: absolute;
    right: calc(100% + 8px);
    top: 50%;
    transform: translateY(-50%);
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
    border: none;
    border-radius: 7px;
    flex: none;
  }

  .note-icon-btn :global(svg),
  .note-icon-static :global(svg) {
    width: 20px;
    height: 20px;
  }

  .note-icon-btn:hover {
    color: var(--tx);
    background: var(--bg-2);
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

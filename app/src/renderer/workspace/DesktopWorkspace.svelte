<!-- Desktop workspace shell framing the floating Page sheet beside SpaceRail and Sidebar. -->
<script lang="ts">
  import { onMount, tick, type Snippet } from "svelte";
  import type { NoteAnchor } from "@jukpo/core/wikilinks";
  import {
    CLOSE_FLUSH_BUDGET_MS,
    type Account,
    type Bridge,
    type NoteKind,
    type SpaceSummary,
    type TreeItem,
  } from "../../bridge";
  import { createCatalogStore } from "../catalog.svelte";
  import { createConnectionAlerts } from "../connection-alerts.svelte";
  import { createOpenNotes } from "../open-notes";
  import { showsReadOnlyTag, spaceBannerFor, spaceCapabilities } from "../space-access";
  import { createSpaceSearch } from "../space-search";
  import { createUndoToast } from "../undo-toast.svelte";
  import { canSplitPane, type PaneId } from "../split-layout";
  import { ancestorsOf, noteDisplayTitle } from "../tree";
  import type { SettingsTab } from "../server-admin";
  import { createWorkspaceController } from "../workspace.svelte";
  import { themeChoice } from "../theme-choice.svelte";
  import { modKeyLabel, tooltip } from "../tooltip.svelte";
  import AppSettingsDialog from "./AppSettingsDialog.svelte";
  import CommentsPanel from "./CommentsPanel.svelte";
  import DeleteSpaceDialog from "./DeleteSpaceDialog.svelte";
  import { desktopShortcut, type DesktopShortcut } from "./desktop-shortcuts";
  import DropPreview from "./DropPreview.svelte";
  import EditSpaceDialog from "./EditSpaceDialog.svelte";
  import FloatingAlert from "./FloatingAlert.svelte";
  import HomeOverview from "./HomeOverview.svelte";
  import Icon from "./Icon.svelte";
  import IconPicker from "./IconPicker.svelte";
  import LeaveSpaceDialog from "./LeaveSpaceDialog.svelte";
  import NoteEditor from "./NoteEditor.svelte";
  import PageIconButton from "./PageIconButton.svelte";
  import PagePath, { type PathCrumb } from "./PagePath.svelte";
  import RefusedEditsDialog from "./RefusedEditsDialog.svelte";
  import { createOverviewNav } from "./overview-nav.svelte";
  import { createPaneDrop } from "./pane-drop.svelte";
  import SearchPanel from "./SearchPanel.svelte";
  import SettingsDialog from "./SettingsDialog.svelte";
  import ShareSpaceDialog from "./ShareSpaceDialog.svelte";
  import Sidebar from "./Sidebar.svelte";
  import SpaceOverview from "./SpaceOverview.svelte";
  import SpaceRail from "./SpaceRail.svelte";
  import SpaceStateBanner from "./SpaceStateBanner.svelte";
  import { allowsSpaceAction, type SpaceAction } from "./space-actions";
  import SplitPanes, { type PaneSlot } from "./SplitPanes.svelte";
  import TabBar from "./TabBar.svelte";
  import Tooltip from "./Tooltip.svelte";
  import TrashPanel from "./TrashPanel.svelte";
  import UndoToast from "./UndoToast.svelte";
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

  // The Space dialog open, named by IDs so it follows the catalog and closes once its action no longer applies.
  let spaceDialog = $state.raw<{ accountId: string; spaceId: string; action: SpaceAction } | undefined>(undefined);
  let iconTarget = $state.raw<{ item: TreeItem; current: string | null; at: { x: number; y: number } } | undefined>(
    undefined,
  );
  type SettingsModal = { kind: "accounts"; initial?: SettingsTab } | { kind: "app-settings" };
  let settingsModal = $state.raw<SettingsModal | undefined>(undefined);
  let showSearch = $state(false);
  let showTrash = $state(false);
  // The Page whose Version history is open, named by ID so it closes once the Page is gone.
  let versionsOf = $state<string | undefined>(undefined);
  let searchFolderId = $state<string | undefined>(undefined);
  const undoToast = createUndoToast();
  let tasksVersion = $state(0);
  let homeVersion = $state(0);
  let commentsVersion = $state(0);
  let searchPanel = $state<SearchPanel>();
  let paneEditors = $state<Partial<Record<PaneId, NoteEditor>>>({});
  let pendingAnchors = $state<Partial<Record<PaneId, { noteId: string; anchor: NoteAnchor; seq: number }>>>({});
  let anchorSeq = 0;
  let paneWidths = $state<Partial<Record<PaneId, number>>>({});
  let paneSurfaces = $state<Partial<Record<PaneId, HTMLDivElement>>>({});
  let paneSheets = $state<Partial<Record<PaneId, HTMLElement>>>({});
  const nav = createOverviewNav(workspace);
  const drop = createPaneDrop(workspace.tabs, () => nav.close());
  let splitPanes = $state<SplitPanes>();

  // Stable per-pane attachment functions so ResizeObservers never re-attach or mutate tracked state synchronously.
  const rowMeasurers: Partial<Record<PaneId, (node: HTMLElement) => () => void>> = {};
  function measureRow(paneId: PaneId) {
    let measurer = rowMeasurers[paneId];
    if (measurer === undefined) {
      measurer = (node: HTMLElement) => {
        const observer = new ResizeObserver(() => {
          const next = Math.round(node.clientWidth);
          if (paneWidths[paneId] !== next) paneWidths[paneId] = next;
        });
        observer.observe(node);
        return () => observer.disconnect();
      };
      rowMeasurers[paneId] = measurer;
    }
    return measurer;
  }

  const modKey = modKeyLabel();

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
    const restore = () => void workspace.items.restore(item).catch((err: unknown) => workspace.reportError(err));
    undoToast.show(`Moved "${label}" to Trash`, restore, epoch);
  }

  function toggleSplitAndFocus(): void {
    const wasSplit = workspace.tabs.isSplit;
    const keepFocus =
      wasSplit &&
      !nav.isOpen &&
      document.activeElement instanceof HTMLElement &&
      splitPanes?.holdsFocus(workspace.tabs.activePaneId) === true &&
      document.activeElement.closest(".note-sheet") !== null;
    nav.close();
    workspace.tabs.toggleSplit();
    if (!keepFocus) void tick().then(() => activeEditor()?.focusBody());
  }

  const activeSpaceId = $derived(workspace.active?.space.id);
  const activeSpaceKey = $derived(
    workspace.active === undefined ? undefined : `${workspace.active.entry.accountId}:${workspace.active.space.id}`,
  );
  const activeCan = $derived(workspace.active === undefined ? undefined : spaceCapabilities(workspace.active.space));
  const showingUnlockGate = $derived(
    workspace.active !== undefined && activeCan?.canBrowse === false && nav.current?.kind !== "home",
  );
  const connectionAlerts = createConnectionAlerts(
    () => catalog.entries,
    () => {
      if (workspace.active === undefined) return [];
      const { entry } = workspace.active;
      if (showingUnlockGate && entry.connection === "offline") return [];
      return [entry];
    },
  );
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
  const versionsTarget = $derived.by(() => {
    const active = workspace.active;
    const note = workspace.items.notes.find((each) => each.id === versionsOf);
    return active === undefined || note === undefined || activeCan?.canBrowse !== true ? undefined : { active, note };
  });
  $effect(() => {
    if (versionsTarget === undefined) versionsOf = undefined;
  });
  const covered = $derived(
    settingsModal !== undefined ||
      showSearch ||
      showTrash ||
      spaceDialog !== undefined ||
      iconTarget !== undefined ||
      versionsTarget !== undefined,
  );

  // Search, Trash, Version history, popovers, pending anchors, and the Undo toast belong to one Account's view of a
  // Space, so they close when another Space or Account becomes active.
  $effect(() => {
    void activeSpaceKey;
    showSearch = false;
    showTrash = false;
    versionsOf = undefined;
    searchFolderId = undefined;
    spaceDialog = undefined;
    iconTarget = undefined;
    pendingAnchors = {};
    undoToast.clear();
  });

  // Drop any unconsumed anchor jump once its pane navigates to another Page or overview.
  $effect(() => {
    if (nav.isOpen) {
      if (Object.values(pendingAnchors).some((entry) => entry !== undefined)) pendingAnchors = {};
      return;
    }
    for (const [key, pending] of Object.entries(pendingAnchors)) {
      const paneId = Number(key);
      if (pending !== undefined && workspace.tabs.openNoteFor(paneId)?.id !== pending.noteId) {
        pendingAnchors = { ...pendingAnchors, [paneId]: undefined };
        return;
      }
    }
  });

  // A Lease lock hides the Space's Pages, and losing edit permission dismisses the icon picker and Undo toast.
  $effect(() => {
    if (activeCan?.canBrowse === false) {
      showSearch = false;
      showTrash = false;
    }
    if (activeCan?.canEdit === false) {
      iconTarget = undefined;
      undoToast.clear();
    }
  });

  function openSpaceDialog(accountId: string, spaceId: string, action: SpaceAction): void {
    nav.cancelPending();
    spaceDialog = { accountId, spaceId, action };
  }

  const flatSpaces = $derived(
    catalog.entries.flatMap((entry) => entry.spaces.map((space) => ({ accountId: entry.accountId, space }))),
  );

  onMount(() => {
    void workspace.spaces.refresh();
    const unsubscribe = bridge.onWorkspaceEvent((event) => {
      if (event.kind === "catalog-changed") {
        void workspace.spaces.refresh().then(async () => {
          await tick();
          commentsVersion++;
        });
      } else if (event.kind === "comments-changed") {
        commentsVersion++;
      } else if (event.kind === "space-changed") {
        homeVersion++;
        if (workspace.active?.space.id === event.spaceId) {
          void workspace.spaces.reload(event.spaceId);
          tasksVersion++;
          spaceSearch.refreshIfIdle(searchPanel);
        }
      } else if (event.kind === "note-updated") {
        openNotes.applyRemoteUpdate(event.spaceId, event.noteId, event.update);
        homeVersion++;
        if (workspace.active?.space.id === event.spaceId) tasksVersion++;
      }
    });
    const unregister = bridge.onBeforeClose(() => openNotes.flushForClose({ retryBudgetMs: CLOSE_FLUSH_BUDGET_MS }));
    return () => {
      unsubscribe();
      unregister();
      void openNotes.dispose();
    };
  });

  function noteInfo(noteId: string): { title: string; icon: string | null; kind?: NoteKind } {
    const found = workspace.items.notes.find((note) => note.id === noteId);
    return {
      title: noteDisplayTitle(found?.title ?? ""),
      icon: found?.icon ?? null,
      ...(found?.kind !== undefined ? { kind: found.kind } : {}),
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

  async function createNoteAndShow(parentId: string | null, title?: string, kind?: NoteKind): Promise<void> {
    const created = await nav.createPage(parentId, title, kind);
    if (created !== undefined && title !== undefined) {
      void tick().then(() => activeEditor()?.focusBody());
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (covered) return;
    const shortcut = desktopShortcut(event);
    if (shortcut !== undefined && runShortcut(shortcut)) event.preventDefault();
  }

  function openAccounts(initial?: SettingsTab): void {
    nav.close();
    settingsModal = { kind: "accounts", initial };
  }

  function openAppSettings(): void {
    nav.close();
    settingsModal = { kind: "app-settings" };
  }

  // Runs a shortcut that applies to the workspace as it stands, and says whether it did.
  function runShortcut(shortcut: DesktopShortcut): boolean {
    if (shortcut.kind === "settings") {
      openAppSettings();
      return true;
    }
    if (shortcut.kind === "toggle-editor-bar") {
      themeChoice.choose({ showEditorBar: !themeChoice.current.showEditorBar });
      return true;
    }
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
    // A locked Space lists no Pages, so only the shortcuts that leave it or move the window apply.
    const browsable = activeCan?.canBrowse === true;
    const hasNotes = browsable && workspace.items.notes.length > 0;
    switch (shortcut.kind) {
      case "search":
        if (!browsable) return false;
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
  function handleUndoShortcut(event: KeyboardEvent): void {
    const toastPage = undoToast.current?.page;
    if (
      toastPage === undefined ||
      nav.isOpen ||
      versionsTarget !== undefined ||
      settingsModal !== undefined ||
      showTrash ||
      showSearch
    ) {
      return;
    }
    if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
    if (event.key.toLowerCase() !== "z") return;
    if (
      (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) &&
      event.target.getAttribute("aria-label") !== "Page title"
    ) {
      return;
    }
    const active = workspace.active;
    if (
      active === undefined ||
      active.entry.accountId !== toastPage.accountId ||
      active.space.id !== toastPage.spaceId
    ) {
      return;
    }
    if (workspace.tabs.openNoteId !== toastPage.noteId) return;
    event.preventDefault();
    event.stopPropagation();
    undoToast.undo();
  }
</script>

<svelte:window onkeydowncapture={handleUndoShortcut} onkeydown={handleKeydown} />

{#snippet alertBanner()}
  <FloatingAlert
    error={workspace.actionError ?? catalog.error}
    ondismisserror={dismissBanner}
    notice={workspace.spaces.vanished === undefined
      ? undefined
      : {
          message: `You no longer have access to “${workspace.spaces.vanished}” — it was deleted or you were removed.`,
          ondismiss: () => workspace.spaces.dismissVanished(),
        }}
    connection={connectionAlerts}
    onsettings={(accountId) => openAccounts({ kind: "account", accountId })}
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
    onspaceaction={(accountId, space, action) => openSpaceDialog(accountId, space.id, action)}
    onaccounts={() => openAccounts()}
    onsettings={() => openAppSettings()}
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
        oncreatenote={(parentId, kind) => {
          void createNoteAndShow(parentId, undefined, kind);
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
        onspaceaction={(action) => openSpaceDialog(active.entry.accountId, active.space.id, action)}
        onaccount={() => openAccounts({ kind: "account", accountId: active.entry.accountId })}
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
      {@const can = spaceCapabilities(active.space)}
      {@const canEdit = can.canEdit}
      {@const canComment = can.canComment}
      {@const banner = spaceBannerFor(active.space)}
      {@const hasNotes = workspace.items.notes.length > 0}
      {@const spaceRevision = workspace.spaces.revisionOf(active.space.id)}
      {@const readOnlyTag = showsReadOnlyTag(active.space)}

      {#snippet stateBanner()}
        {#if banner !== undefined}
          <SpaceStateBanner
            {banner}
            space={active.space}
            onreview={() => openSpaceDialog(active.entry.accountId, active.space.id, "refused")}
          />
        {/if}
      {/snippet}

      {#snippet paneContent(paneId: PaneId, pathLabel: string, bannerSlot?: Snippet)}
        {@const paneNote = workspace.tabs.openNoteFor(paneId)}
        {@const isActivePane = workspace.tabs.activePaneId === paneId}
        {@const paneEditor = paneEditors[paneId]}
        {@const pageComments = paneNote === undefined ? undefined : paneEditor?.comments}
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
          readOnly={readOnlyTag}
          onversions={paneNote === undefined
            ? undefined
            : () => {
                undoToast.clear();
                versionsOf = paneNote.id;
              }}
          comments={pageComments === undefined
            ? undefined
            : {
                openCount: pageComments.threads.filter((thread) => thread.status === "open").length,
                open: pageComments.panelOpen,
                ontoggle: () => pageComments.togglePanel(),
              }}
        />
        {@render bannerSlot?.()}

        {#if paneNote !== undefined}
          {@const useMargin = (paneWidths[paneId] ?? 900) >= 720}
          {@const showMargin = pageComments?.panelOpen === true && useMargin}
          <div class="page-row" {@attach measureRow(paneId)}>
            <div class="note-surface" class:with-margin={showMargin} bind:this={paneSurfaces[paneId]}>
              <div class="page-stage">
                <article class="note-sheet" bind:this={paneSheets[paneId]}>
                  {#key `${active.entry.accountId}:${active.space.id}:${paneNote.id}:${spaceRevision}`}
                    <NoteEditor
                      bind:this={paneEditors[paneId]}
                      active={isActivePane && !nav.isOpen}
                      {covered}
                      notes={openNotes}
                      {bridge}
                      commentsBridge={bridge.comments}
                      accountId={active.entry.accountId}
                      spaceId={active.space.id}
                      noteId={paneNote.id}
                      spaceNotes={workspace.items.notes}
                      spaceFolders={workspace.items.folders}
                      {canEdit}
                      {canComment}
                      {commentsVersion}
                      ontitle={(noteId, title) => workspace.items.showLiveTitle(noteId, title, `pane-${paneId}`)}
                      onerror={(error) => workspace.reportError(error)}
                      pendingAnchor={pendingAnchors[paneId]?.noteId === paneNote.id
                        ? pendingAnchors[paneId]
                        : undefined}
                      onanchorconsumed={(seq) => {
                        if (pendingAnchors[paneId]?.seq === seq) {
                          pendingAnchors = { ...pendingAnchors, [paneId]: undefined };
                        }
                      }}
                      onopen={(noteId, mode, anchor) => {
                        const sameNote = noteId === paneNote.id && mode === "current";
                        workspace.tabs.open(noteId, mode, paneId);
                        if (anchor === undefined) {
                          if (pendingAnchors[paneId] !== undefined) {
                            pendingAnchors = { ...pendingAnchors, [paneId]: undefined };
                          }
                          return;
                        }
                        if (sameNote) {
                          paneEditors[paneId]?.scrollToAnchor(anchor);
                        } else {
                          pendingAnchors = { ...pendingAnchors, [paneId]: { noteId, anchor, seq: ++anchorSeq } };
                        }
                      }}
                      oncreatepage={async () => (await workspace.items.addNote(paneNote.parentId))?.id}
                    >
                      {#snippet leading()}
                        <PageIconButton
                          icon={paneNote.icon}
                          onpick={canEdit
                            ? (at) =>
                                (iconTarget = { item: { kind: "note", id: paneNote.id }, current: paneNote.icon, at })
                            : undefined}
                        />
                      {/snippet}
                    </NoteEditor>
                  {/key}
                </article>
                {#if showMargin && pageComments !== undefined}
                  <CommentsPanel
                    mode="margin"
                    comments={pageComments}
                    detached={(threadId) => paneEditor?.isDetached(threadId) ?? false}
                    anchorOf={(threadId) => paneEditor?.commentAnchor(threadId)}
                    layoutVersion={paneEditor?.commentLayout() ?? 0}
                    pageElement={paneSheets[paneId]}
                    scrollContainer={paneSurfaces[paneId]}
                  />
                {/if}
              </div>
            </div>
            {#if pageComments?.panelOpen === true && !useMargin}
              <CommentsPanel
                mode="drawer"
                comments={pageComments}
                detached={(threadId) => paneEditor?.isDetached(threadId) ?? false}
              />
            {/if}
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
              ondropnote={(noteId, toGap) => drop.landInStrip(noteId, pane.id, toGap)}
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
          {@render paneContent(
            pane.id,
            split ? `Page path (${label})` : "Page path",
            isTopLeft ? stateBanner : undefined,
          )}
          {#if preview !== undefined}<DropPreview {preview} />{/if}
        </div>
      {/snippet}

      {#if showingUnlockGate}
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
        </div>
        <div class="sheet">
          {@render alertBanner()}
          <UnlockSpacesGate
            account={active.entry.account}
            spaceName={active.space.name}
            onunlock={async (password) => {
              const unlocked = await workspace.spaces.unlock(active.entry.accountId, password);
              if (unlocked) void openNotes.flushAll();
              return unlocked;
            }}
          />
        </div>
      {:else if !nav.isOpen}
        <SplitPanes bind:this={splitPanes} tabs={workspace.tabs} hasPages={hasNotes} pane={splitPane} />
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
              ondropnote={(noteId, toGap) => drop.landInStrip(noteId, overviewPaneId, toGap)}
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
            readOnly={nav.current?.kind !== "home" && readOnlyTag}
          />
          {#if nav.current?.kind !== "home"}{@render stateBanner()}{/if}

          <div class="note-surface">
            <div class="note-sheet">
              {#if nav.current?.kind === "home"}
                {@render homeOverview()}
              {:else}
                {#key spaceRevision}
                  <SpaceOverview
                    accountId={active.entry.accountId}
                    account={active.entry.account}
                    space={active.space}
                    folder={nav.folder}
                    folders={workspace.items.folders}
                    notes={workspace.items.notes}
                    {openNotes}
                    {bridge}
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
                    onspaceaction={(action) => openSpaceDialog(active.entry.accountId, active.space.id, action)}
                    onerror={(error) => workspace.reportError(error)}
                  />
                {/key}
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
        {@render alertBanner()}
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

{#if dialogTarget !== undefined}
  {@const { entry, space, action } = dialogTarget}
  {@const close = () => (spaceDialog = undefined)}
  {#if action === "edit"}
    <EditSpaceDialog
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
      onleave={() => openSpaceDialog(entry.accountId, space.id, "leave")}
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
    <DeleteSpaceDialog {space} ondelete={() => workspace.spaces.remove(entry.accountId, space.id)} onclose={close} />
  {:else}
    <RefusedEditsDialog
      {bridge}
      {space}
      noteTitles={space.id === activeSpaceId
        ? new Map(workspace.items.notes.map((note) => [note.id, note.title]))
        : undefined}
      ondrop={(noteId) => workspace.spaces.dropRefusedEdits(entry.accountId, space.id, noteId)}
      onclose={close}
    />
  {/if}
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
    canEdit={spaceCapabilities(active.space).canEdit}
    onrestore={(item) => workspace.items.restore(item)}
    onerase={(item) => workspace.items.erase(item)}
    onempty={() => workspace.items.emptyTrash()}
    onclose={() => (showTrash = false)}
  />
{/if}

{#if versionsTarget !== undefined}
  {@const { active, note } = versionsTarget}
  {@const targetPage = { accountId: active.entry.accountId, spaceId: active.space.id, noteId: note.id }}
  {#key `${targetPage.accountId}:${targetPage.spaceId}:${targetPage.noteId}`}
    <VersionHistory
      layout="desktop"
      {bridge}
      page={targetPage}
      title={note.title}
      canEdit={spaceCapabilities(active.space).canEdit}
      connection={active.entry.connection}
      serverName={active.entry.account.serverName}
      flush={() => openNotes.flushNote(targetPage.accountId, targetPage.spaceId, targetPage.noteId)}
      pageTitle={(noteId) => noteInfo(noteId).title}
      onrestored={(undo) => {
        const current = versionsTarget;
        if (
          current === undefined ||
          current.active.entry.accountId !== targetPage.accountId ||
          current.active.space.id !== targetPage.spaceId ||
          current.note.id !== targetPage.noteId
        ) {
          return;
        }
        const restoredPage = {
          accountId: current.active.entry.accountId,
          spaceId: current.active.space.id,
          noteId: current.note.id,
        };
        versionsOf = undefined;
        undoToast.show(
          "Version restored",
          () => void undo().catch((err: unknown) => workspace.reportError(err)),
          undefined,
          restoredPage,
        );
      }}
      onclose={() => (versionsOf = undefined)}
    />
  {/key}
{/if}

<UndoToast toast={undoToast} />

{#if settingsModal?.kind === "accounts"}
  <SettingsDialog
    {bridge}
    catalog={catalog.entries}
    initial={settingsModal.initial}
    {onadd}
    {onaccountschange}
    onclose={() => (settingsModal = undefined)}
  />
{:else if settingsModal?.kind === "app-settings"}
  <AppSettingsDialog layout="desktop" onclose={() => (settingsModal = undefined)} />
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

  /* The Page beside its Comments panel, which a narrow pane lays over the Page's right edge instead. */
  .page-row {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .note-surface {
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
    padding: 16px 64px 40px;
  }

  .note-surface.with-margin {
    padding-inline: 44px 24px;
  }

  .page-stage {
    display: flex;
    align-items: flex-start;
    justify-content: center;
    gap: 28px;
    min-height: 100%;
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
    max-width: var(--page-max-width, 680px);
    margin: 0 auto;
  }

  .page-stage > .note-sheet {
    flex: 1 1 var(--page-max-width, 680px);
    min-width: 0;
    margin: 0;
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
    font-size: 1.3rem;
  }

  .new-note-btn {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 6px 12px;
    font-size: 1.25rem;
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

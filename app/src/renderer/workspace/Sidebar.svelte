<!-- Resizable Space sidebar with Space title header, quiet Search trigger, NoteTree, and compact account footer. -->
<script lang="ts">
  import type {
    Account,
    ConnectionState,
    FolderSummary,
    NoteKind,
    NoteSummary,
    SpaceSummary,
    TreeItem,
  } from "../../bridge";
  import { describeConnection, roleLabels } from "../format";
  import { personDisplayName } from "../server-admin";
  import { spaceCapabilities } from "../space-access";
  import type { SplitEdge } from "../split-layout";
  import type { OpenMode } from "../tabs";
  import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from "../workspace.svelte";
  import { tooltip } from "../tooltip.svelte";
  import ContextMenu from "./ContextMenu.svelte";
  import Icon from "./Icon.svelte";
  import NoteTree from "./NoteTree.svelte";
  import { spaceMenuActions, type SpaceAction } from "./space-actions";
  import SpaceTile from "./SpaceTile.svelte";

  let {
    account,
    connection,
    space,
    width,
    folders,
    notes,
    openNoteId,
    openFolderId,
    overviewOpen = false,
    collapsedFolders,
    ontogglefolder,
    onexpandfolder,
    onresize,
    onhide,
    onoverview,
    onopenfolder,
    onopen,
    oncreatenote,
    oncreatefolder,
    onrenamefolder,
    onpickicon,
    onmove,
    ondelete,
    onsplitnote,
    ondragnote,
    trashCount,
    ontrash,
    onspaceaction,
    onaccount,
    onsearch,
  }: {
    account: Account;
    connection: ConnectionState;
    space: SpaceSummary;
    width: number;
    folders: readonly FolderSummary[];
    notes: readonly NoteSummary[];
    openNoteId: string | undefined;
    openFolderId?: string;
    overviewOpen?: boolean;
    collapsedFolders: ReadonlySet<string>;
    ontogglefolder: (folderId: string) => void;
    onexpandfolder: (folderId: string) => void;
    onresize: (width: number) => void;
    onhide: () => void;
    onoverview: () => void;
    onopenfolder: (folderId: string) => void;
    onopen: (noteId: string, mode: OpenMode) => void;
    oncreatenote: (parentId: string | null, kind?: NoteKind) => void;
    oncreatefolder: (parentId: string | null, name: string) => Promise<FolderSummary | undefined>;
    onrenamefolder: (folderId: string, name: string) => void;
    onpickicon: (item: TreeItem, current: string | null, at: { x: number; y: number }) => void;
    onmove: (item: TreeItem, parentId: string | null) => void;
    ondelete: (item: TreeItem) => void;
    onsplitnote?: (noteId: string, edge: SplitEdge) => void;
    ondragnote: (noteId: string | undefined) => void;
    trashCount: number;
    ontrash: () => void;
    onspaceaction: (action: SpaceAction) => void;
    onaccount: () => void;
    onsearch: () => void;
  } = $props();

  const mac = document.documentElement.dataset.platform === "mac";
  const searchKeys = mac ? "⌘K" : "Ctrl+K";
  const sidebarKeys = mac ? "⌘B" : "Ctrl+B";

  let menu = $state<{ label: string; at: { x: number; y: number; edge?: "right" } } | undefined>(undefined);
  let stopResize: (() => void) | undefined;

  const can = $derived(spaceCapabilities(space));
  const spaceActions = $derived(spaceMenuActions(space, (action) => onspaceaction(action)));
  const connectionInfo = $derived(describeConnection(connection, account.serverName));

  $effect(() => () => {
    stopResize?.();
    stopResize = undefined;
  });

  function openSpaceOptions(event: MouseEvent & { currentTarget: HTMLElement }): void {
    const { right, top } = event.currentTarget.getBoundingClientRect();
    menu = { label: space.name, at: { x: right, y: top - 4, edge: "right" } };
  }

  function startResize(event: PointerEvent & { currentTarget: HTMLElement }): void {
    event.preventDefault();
    stopResize?.();
    const startX = event.clientX;
    const startWidth = width;
    const handleMove = (moveEvent: PointerEvent) => {
      onresize(startWidth + moveEvent.clientX - startX);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      if (stopResize === cleanup) stopResize = undefined;
    };
    stopResize = cleanup;
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  }
</script>

<nav class="sidebar" aria-label="Space sidebar" style:width="{width}px">
  <header class="window-drag">
    {#if can.canBrowse}
      <button
        type="button"
        class="search"
        aria-label="Search pages"
        aria-keyshortcuts={searchKeys === "⌘K" ? "Meta+K" : "Control+K"}
        {@attach tooltip({ label: "Search pages", keys: searchKeys, side: "bottom" })}
        onclick={onsearch}
      >
        <Icon name="search" />
        <span class="search-text">Search…</span>
      </button>
    {/if}
    <button
      type="button"
      class="icon hide-btn"
      aria-label="Hide sidebar"
      {@attach tooltip({ label: "Hide sidebar", keys: sidebarKeys, side: "bottom" })}
      onclick={onhide}
    >
      <Icon name="sidebar" />
    </button>
  </header>

  <div class="tree-wrap">
    {#snippet spaceHome()}
      <button
        type="button"
        class="space-home"
        class:active={overviewOpen && openFolderId === undefined}
        aria-label="Open {space.name} overview"
        aria-current={overviewOpen && openFolderId === undefined ? "page" : undefined}
        {@attach tooltip({ label: `${space.name} overview`, side: "right" })}
        onclick={onoverview}
      >
        <SpaceTile name={space.name} color={space.color} icon={space.icon} size={18} />
        <span class="space-home-name">{space.name}</span>
      </button>
    {/snippet}
    {#if can.canBrowse}
      <NoteTree
        {folders}
        {notes}
        {openNoteId}
        {openFolderId}
        {overviewOpen}
        canEdit={can.canEdit}
        {collapsedFolders}
        {ontogglefolder}
        {onexpandfolder}
        {onopen}
        {onopenfolder}
        {oncreatenote}
        {oncreatefolder}
        {onrenamefolder}
        {onpickicon}
        {onmove}
        {ondelete}
        {onsplitnote}
        {ondragnote}
        top={spaceHome}
      />
    {:else}
      <div class="locked-tree">
        {@render spaceHome()}
        <p class="locked-note"><Icon name="lock" /> Locked until you unlock it with your password.</p>
      </div>
    {/if}
  </div>

  {#if can.canBrowse}
    <div class="trash-bar">
      <button type="button" class="trash-btn" onclick={ontrash}>
        <Icon name="trash" />
        <span>Trash</span>
        {#if trashCount > 0}
          <span class="trash-count">{trashCount}</span>
        {/if}
      </button>
    </div>
  {/if}

  <footer>
    <span
      class="status-hit"
      role="status"
      aria-label={connectionInfo.statusLabel}
      {@attach tooltip(() => ({ label: connectionInfo.statusLabel, side: "top" }))}
    >
      <span class="status-dot {connectionInfo.tone}" aria-hidden="true"></span>
    </span>
    <button
      type="button"
      class="who"
      aria-label="Account ({personDisplayName(account)})"
      {@attach tooltip("Account settings")}
      onclick={onaccount}
    >
      <span class="who-name">{personDisplayName(account)}</span>
      <span class="who-meta">{account.serverName} · {roleLabels[space.role]}</span>
    </button>
    {#if spaceActions.length > 0}
      <button
        type="button"
        class="icon"
        class:attention={space.hasRefusedEdits}
        aria-label="Space options"
        {@attach tooltip("Space options")}
        onclick={openSpaceOptions}
      >
        <Icon name="more" />
      </button>
    {/if}
  </footer>

  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="edge"
    role="separator"
    aria-label="Resize sidebar"
    aria-orientation="vertical"
    aria-valuenow={width}
    aria-valuemin={SIDEBAR_MIN_WIDTH}
    aria-valuemax={SIDEBAR_MAX_WIDTH}
    tabindex="0"
    onpointerdown={startResize}
    onkeydown={(event) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onresize(width - 20);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        onresize(width + 20);
      }
    }}
    ondblclick={() => onresize(SIDEBAR_DEFAULT_WIDTH)}
  ></div>
</nav>

{#if menu !== undefined && spaceActions.length > 0}
  <ContextMenu label={menu.label} at={menu.at} actions={spaceActions} onclose={() => (menu = undefined)} />
{/if}

<style>
  nav {
    position: relative;
    grid-column: 2;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg-2);
  }

  header {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    gap: 6px;
    height: var(--tab-row);
    padding: 0 8px;
  }

  :global(:root[data-platform="mac"]) header {
    grid-template-rows: var(--tab-row) auto;
    row-gap: 4px;
    height: auto;
    padding-bottom: 4px;
  }

  :global(:root[data-platform="mac"]) .search {
    grid-row: 2;
    grid-column: 1 / -1;
  }

  .hide-btn {
    grid-column: 2;
  }

  :global(:root[data-platform="mac"]) .hide-btn {
    grid-row: 1;
    align-self: center;
  }

  .search {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 6px 0 8px;
    color: var(--tx-4);
    text-align: left;
    background: var(--bg-3);
    border-radius: 6px;
    font-size: 1.3rem;
    user-select: none;
    -webkit-app-region: no-drag;
  }

  .search:hover {
    color: var(--tx-3);
    background: var(--bg-4);
  }

  .search-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .space-home {
    display: flex;
    align-items: center;
    gap: 7px;
    width: 100%;
    height: 30px;
    margin-bottom: 2px;
    padding: 0 6px;
    font-size: 1.3rem;
    font-weight: 500;
    color: var(--tx);
    text-align: left;
    background: none;
    border-radius: 6px;
  }

  .space-home:hover {
    background: var(--bg-3);
  }

  .space-home.active {
    background: var(--bg-4);
  }

  .space-home-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tree-wrap {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    padding: 8px 8px 4px;
  }

  .locked-tree {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .locked-note {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    padding: 0 8px;
    font-size: 1.2rem;
    color: var(--tx-4);
  }

  .trash-bar {
    padding: 2px 8px 6px;
  }

  .trash-btn {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 8px;
    font-size: 1.3rem;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .trash-btn:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .trash-count {
    margin-left: auto;
    padding: 1px 6px;
    font-size: 1.1rem;
    font-weight: 500;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 999px;
  }

  .icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .icon:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .icon.attention {
    position: relative;
  }

  .icon.attention::after {
    position: absolute;
    top: 5px;
    right: 5px;
    width: 6px;
    height: 6px;
    background: var(--ember-text);
    border-radius: 50%;
    content: "";
  }

  footer {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
    height: 36px;
    margin-bottom: 8px;
    padding: 0 8px 0 8px;
  }

  .status-hit {
    display: grid;
    place-items: center;
    flex: none;
    width: 16px;
    height: 16px;
  }

  .status-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--moss-text);
  }

  .status-dot.pending {
    background: var(--accent);
  }

  .status-dot.error {
    background: var(--ember-text);
  }

  .who {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: flex-start;
    gap: 1px;
    min-width: 0;
    overflow: hidden;
    padding: 3px 6px;
    margin-left: -2px;
    line-height: 1.25;
    text-align: left;
    background: transparent;
    border-radius: 6px;
  }

  .who:hover {
    background: var(--bg-3);
  }

  .who:hover .who-name {
    color: var(--tx);
  }

  .who-name {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 1.25rem;
    font-weight: 500;
    color: var(--tx-2);
  }

  .who-meta {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 1.1rem;
    color: var(--tx-4);
  }

  .edge {
    position: absolute;
    inset: 0 0 0 auto;
    width: 8px;
    cursor: col-resize;
    touch-action: none;
  }

  .edge::after {
    content: "";
    position: absolute;
    inset: 8px 3px;
    border-radius: 1px;
  }

  .edge:hover::after,
  .edge:active::after,
  .edge:focus-visible::after {
    background: var(--bg-5);
  }

  .edge:focus-visible {
    outline: none;
  }
</style>

<!-- Resizable Space sidebar with a search button header, NoteTree, and Space footer menu. -->
<script lang="ts">
  import type { Account, FolderSummary, NoteSummary, SpaceSummary, TreeItem } from "../../bridge";
  import type { OpenMode } from "../tabs";
  import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from "../workspace.svelte";
  import ContextMenu, { type MenuAction } from "./ContextMenu.svelte";
  import Icon from "./Icon.svelte";
  import NoteTree from "./NoteTree.svelte";

  let {
    account,
    space,
    width,
    folders,
    notes,
    openNoteId,
    onresize,
    onhide,
    onopen,
    oncreatenote,
    oncreatefolder,
    onrenamefolder,
    onpickicon,
    onmove,
    ondelete,
    oneditspace,
    onsearch,
  }: {
    account: Account;
    space: SpaceSummary;
    width: number;
    folders: readonly FolderSummary[];
    notes: readonly NoteSummary[];
    openNoteId: string | undefined;
    onresize: (width: number) => void;
    onhide: () => void;
    onopen: (noteId: string, mode: OpenMode) => void;
    oncreatenote: (parentId: string | null) => void;
    oncreatefolder: (parentId: string | null, name: string) => Promise<FolderSummary | undefined>;
    onrenamefolder: (folderId: string, name: string) => void;
    onpickicon: (item: TreeItem, current: string | null, at: { x: number; y: number }) => void;
    onmove: (item: TreeItem, parentId: string | null) => void;
    ondelete: (item: TreeItem) => void;
    oneditspace: () => void;
    onsearch: () => void;
  } = $props();

  const searchKeys = document.documentElement.dataset.platform === "mac" ? "⌘K" : "Ctrl+K";

  let menu = $state<{ label: string; at: { x: number; y: number; edge?: "right" }; actions: MenuAction[] } | undefined>(
    undefined,
  );
  let stopResize: (() => void) | undefined;

  const canEdit = $derived(space.role === "owner" || space.role === "editor");

  $effect(() => () => {
    stopResize?.();
    stopResize = undefined;
  });

  function openSpaceOptions(event: MouseEvent & { currentTarget: HTMLElement }): void {
    const { right, top } = event.currentTarget.getBoundingClientRect();
    const actions: MenuAction[] = [
      {
        label: "Edit space…",
        icon: "shapes",
        run: oneditspace,
      },
    ];
    menu = { label: space.name, at: { x: right, y: top - 4, edge: "right" }, actions };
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
  <div class="body">
    <header class="window-drag">
      <button
        type="button"
        class="search"
        aria-label="Search pages"
        aria-keyshortcuts={searchKeys === "⌘K" ? "Meta+K" : "Control+K"}
        title="Search pages ({searchKeys})"
        onclick={onsearch}
      >
        <Icon name="search" />
        <span class="search-text">Search</span>
        <kbd>{searchKeys}</kbd>
      </button>
      <button type="button" class="icon" aria-label="Hide sidebar" title="Hide sidebar" onclick={onhide}>
        <Icon name="sidebar" />
      </button>
    </header>

    <NoteTree
      {folders}
      {notes}
      {openNoteId}
      {canEdit}
      {onopen}
      {oncreatenote}
      {oncreatefolder}
      {onrenamefolder}
      {onpickicon}
      {onmove}
      {ondelete}
    />
  </div>

  <footer>
    <div class="here">
      <span class="space-name">{space.name}</span>
      <span class="who">{account.displayName} · {account.serverName}</span>
    </div>
    {#if space.role === "owner"}
      <button type="button" class="icon" aria-label="Space options" title="Space options" onclick={openSpaceOptions}>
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

{#if menu !== undefined}
  <ContextMenu label={menu.label} at={menu.at} actions={menu.actions} onclose={() => (menu = undefined)} />
{/if}

<style>
  nav {
    position: relative;
    grid-column: 2;
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 0 8px 8px;
    background: var(--bg-2);
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
    padding-bottom: 8px;
  }

  header {
    position: relative;
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: end;
    gap: 4px;
    height: var(--tab-row);
  }

  :global(:root[data-platform="mac"]) header {
    grid-template-rows: var(--tab-row) auto;
    row-gap: 8px;
    height: auto;
  }

  :global(:root[data-platform="mac"]) header::after {
    content: "";
    position: absolute;
    top: calc(var(--tab-row) - 1px);
    right: 0;
    left: -8px;
    height: 1px;
    background: var(--bg-4);
    pointer-events: none;
  }

  :global(:root[data-platform="mac"]) .search {
    grid-row: 2;
    grid-column: 1 / -1;
  }

  :global(:root[data-platform="mac"]) header .icon {
    grid-row: 1;
    grid-column: 2;
    align-self: center;
  }

  .search {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    height: 30px;
    padding: 0 6px 0 8px;
    color: var(--tx-4);
    text-align: left;
    background: var(--bg-3);
    border-radius: 6px;
    font-size: 13px;
    user-select: none;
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

  kbd {
    flex: none;
    padding: 1px 5px;
    font-family: inherit;
    font-size: 11px;
    color: var(--tx-4);
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 4px;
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

  footer {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 8px 0 0 8px;
    border-top: 1px solid var(--bg-4);
  }

  .here {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    line-height: 1.25;
  }

  .space-name,
  .who {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .space-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--tx);
  }

  .who {
    font-size: 11px;
    color: var(--tx-3);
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

<!-- Mobile Space and Folder overview with scoped search, README card, task rollup, and touch directory. -->
<script lang="ts">
  import { onDestroy, untrack, type Snippet } from "svelte";
  import type { Bridge, FolderSummary, NoteSummary, SpaceSummary, TreeItem } from "../../bridge";
  import type { OpenNotes } from "../open-notes";
  import { createTouchDrag } from "../touch-drag.svelte";
  import {
    ancestorsOf,
    buildTree,
    contentsSummary,
    findReadme,
    folderContents,
    noteDisplayTitle,
    subtreeFolderCount,
    subtreeNotes,
    type NoteSort,
    type TreeNode,
  } from "../tree";
  import Icon from "./Icon.svelte";
  import MobileBar from "./MobileBar.svelte";
  import OverviewReadmeCard from "./OverviewReadmeCard.svelte";
  import OverviewTasksSection from "./OverviewTasksSection.svelte";
  import SpaceTile from "./SpaceTile.svelte";

  let {
    accountId,
    space,
    folders,
    notes,
    folder,
    openNotes,
    bridge,
    tasksVersion,
    sort,
    canEdit,
    back,
    notice,
    onopenfolder,
    onopennote,
    onopenadd,
    onopensort,
    onmoveitem,
    onitemoptions,
    oneditspace,
    onoptions,
    onsearch,
    onsearchscoped,
    trashCount,
    ontrash,
    onerror,
  }: {
    accountId: string;
    space: SpaceSummary;
    folders: readonly FolderSummary[];
    notes: readonly NoteSummary[];
    folder: FolderSummary | undefined;
    openNotes: OpenNotes;
    bridge: Pick<Bridge, "attachments" | "index" | "web" | "onWorkspaceEvent">;
    tasksVersion: number;
    sort: NoteSort;
    canEdit: boolean;
    back: { to: string; onclick: () => void };
    /** Why the Space can't be edited, shown under the bar (D4, M14, N13). */
    notice?: Snippet;
    onopenfolder: (folderId: string | null) => void;
    onopennote: (noteId: string) => void;
    onopenadd: () => void;
    onopensort: () => void;
    onmoveitem: (item: TreeItem, targetParentId: string | null) => void;
    onitemoptions: (item: TreeItem, name: string, icon: string | null) => void;
    oneditspace: (() => void) | undefined;
    onoptions: (() => void) | undefined;
    onsearch: () => void;
    onsearchscoped: () => void;
    trashCount: number;
    ontrash: () => void;
    onerror: (error: unknown) => void;
  } = $props();

  type DraggedItem = { item: TreeItem; name: string; icon: string | null };
  type DropTarget = { kind: "folder"; id: string } | { kind: "crumb"; parentId: string | null };

  const parentId = $derived(folder?.id ?? null);
  const title = $derived(folder?.name ?? space.name);
  const nodes = $derived(folderContents(buildTree(folders, notes, sort), parentId) ?? []);
  const scopedNotes = $derived(subtreeNotes(notes, folders, parentId));
  const subfolderCount = $derived(subtreeFolderCount(folders, parentId));
  const readme = $derived(findReadme(notes, parentId));
  const crumbs = $derived(
    folder === undefined
      ? []
      : ancestorsOf(folders, folder.parentId).flatMap((id) => folders.filter((candidate) => candidate.id === id)),
  );

  let scrollEl = $state<HTMLDivElement | undefined>(undefined);
  let dropTarget = $state.raw<DropTarget | undefined>(undefined);

  function resolveDropTarget(x: number, y: number, payload: DraggedItem): DropTarget | undefined {
    for (const element of document.elementsFromPoint(x, y)) {
      if (!(element instanceof HTMLElement)) continue;
      const folderId = element.dataset.dropFolder;
      if (folderId !== undefined) {
        if (payload.item.kind === "folder" && payload.item.id === folderId) return undefined;
        return { kind: "folder", id: folderId };
      }
      const parentKey = element.dataset.dropParent;
      if (parentKey !== undefined) {
        return { kind: "crumb", parentId: parentKey === "root" ? null : parentKey };
      }
    }
    return undefined;
  }

  const drag = createTouchDrag<DraggedItem>({
    getScrollContainer: () => scrollEl,
    onMove(x, y, payload) {
      dropTarget = resolveDropTarget(x, y, payload);
    },
    onDrop(x, y, payload) {
      const target = resolveDropTarget(x, y, payload);
      dropTarget = undefined;
      if (!canEdit || target === undefined) return;
      onmoveitem(payload.item, target.kind === "folder" ? target.id : target.parentId);
    },
    onCancel() {
      dropTarget = undefined;
    },
  });

  onDestroy(() => drag.cancel());

  let lastLocation = "";

  $effect(() => {
    if (!canEdit) {
      untrack(() => drag.cancel());
    }
  });

  $effect(() => {
    const location = `${space.id}:${folder?.id ?? ""}`;
    if (location === lastLocation) return;
    lastLocation = location;
    untrack(() => drag.cancel());
    if (scrollEl !== undefined) scrollEl.scrollTop = 0;
  });

  function beginDrag(event: PointerEvent, node: TreeNode, name: string, icon: string | null): void {
    if (!canEdit) return;
    const item: TreeItem =
      node.kind === "folder" ? { kind: "folder", id: node.folder.id } : { kind: "note", id: node.note.id };
    const row = event.currentTarget instanceof HTMLElement ? event.currentTarget.closest("li") : null;
    drag.startPress(event, { item, name, icon }, row);
  }

  function isDraggingNode(node: TreeNode): boolean {
    const active = drag.active;
    if (active === undefined) return false;
    return node.kind === "folder"
      ? active.payload.item.kind === "folder" && active.payload.item.id === node.folder.id
      : active.payload.item.kind === "note" && active.payload.item.id === node.note.id;
  }

  function showOptions(node: TreeNode): void {
    if (node.kind === "folder") {
      onitemoptions({ kind: "folder", id: node.folder.id }, node.folder.name, node.folder.icon);
    } else {
      onitemoptions({ kind: "note", id: node.note.id }, noteDisplayTitle(node.note.title), node.note.icon);
    }
  }
</script>

<MobileBar {back}>
  <button type="button" aria-label="Search pages" title="Search pages" onclick={onsearch}>
    <Icon name="search" />
  </button>
  <button type="button" aria-label="Sort pages" title="Sort pages" onclick={onopensort}>
    <Icon name="sort" />
  </button>
  {#if onoptions !== undefined}
    {@const optionsLabel = folder === undefined ? "Space options" : "Folder options"}
    <button type="button" aria-label={optionsLabel} title={optionsLabel} onclick={onoptions}>
      <Icon name="more" />
    </button>
  {/if}
</MobileBar>
{@render notice?.()}

<div class="scroll" class:drag-active={drag.active !== undefined} bind:this={scrollEl}>
  {#if folder !== undefined}
    <nav class="crumbs" aria-label="Folder path">
      <button
        type="button"
        class="crumb"
        class:drop-target={dropTarget?.kind === "crumb" && dropTarget.parentId === null}
        data-drop-parent="root"
        onclick={() => onopenfolder(null)}
      >
        {space.name}
      </button>
      {#each crumbs as crumb (crumb.id)}
        <span class="sep" aria-hidden="true"><Icon name="chevron" /></span>
        <button
          type="button"
          class="crumb"
          class:drop-target={dropTarget?.kind === "crumb" && dropTarget.parentId === crumb.id}
          data-drop-parent={crumb.id}
          onclick={() => onopenfolder(crumb.id)}
        >
          {crumb.name}
        </button>
      {/each}
      <span class="sep" aria-hidden="true"><Icon name="chevron" /></span>
      <span class="crumb current" aria-current="location">{folder.name}</span>
    </nav>
  {/if}

  <div class="title-row">
    {#if folder === undefined}
      {#if oneditspace !== undefined}
        <button type="button" class="space-icon-btn" aria-label="Edit {space.name}" onclick={oneditspace}>
          <SpaceTile name={space.name} color={space.color} icon={space.icon} size={34} />
        </button>
      {:else}
        <SpaceTile name={space.name} color={space.color} icon={space.icon} size={34} />
      {/if}
    {:else}
      <span class="folder-tile" aria-hidden="true"><Icon name="folder" icon={folder.icon} /></span>
    {/if}
    <div class="title-stack">
      <h1>{title}</h1>
      <p class="overview-meta">
        <span>{scopedNotes.length} {scopedNotes.length === 1 ? "page" : "pages"}</span>
        {#if subfolderCount > 0}
          <span aria-hidden="true">·</span>
          <span>{subfolderCount} {subfolderCount === 1 ? "folder" : "folders"}</span>
        {/if}
        {#if !canEdit}
          <span aria-hidden="true">·</span>
          <span>View only</span>
        {/if}
      </p>
    </div>
  </div>

  <div class="overview-sections">
    <button type="button" class="search-bar" onclick={onsearchscoped}>
      <Icon name="search" />
      <span class="search-placeholder">Search in {title}…</span>
    </button>

    {#if readme !== undefined}
      <OverviewReadmeCard
        {accountId}
        spaceId={space.id}
        {readme}
        {notes}
        {folders}
        {openNotes}
        {bridge}
        {canEdit}
        layout="mobile"
        onopen={(noteId) => onopennote(noteId)}
        {onerror}
      />
    {/if}

    <OverviewTasksSection
      {accountId}
      spaceId={space.id}
      folderId={parentId}
      {folders}
      {notes}
      {openNotes}
      {bridge}
      {canEdit}
      {tasksVersion}
      layout="mobile"
      onopen={(noteId) => onopennote(noteId)}
      {onerror}
    />

    {#if nodes.length === 0}
      <div class="empty">
        <p>Nothing in {title} yet.</p>
        {#if canEdit}
          <p class="hint">Add a page or a folder below.</p>
        {/if}
      </div>
    {:else}
      <ul class="list" aria-label="Folders and pages in {title}">
        {#each nodes as node (node.kind === "folder" ? `f:${node.folder.id}` : `n:${node.note.id}`)}
          {@const name = node.kind === "folder" ? node.folder.name : noteDisplayTitle(node.note.title)}
          {@const icon = node.kind === "folder" ? node.folder.icon : node.note.icon}
          <li
            class="row"
            class:dragging={isDraggingNode(node)}
            class:drop-target={node.kind === "folder" &&
              dropTarget?.kind === "folder" &&
              dropTarget.id === node.folder.id}
            data-drop-folder={node.kind === "folder" ? node.folder.id : undefined}
          >
            {#if node.kind === "folder"}
              {@const childNotes = node.children.filter((child) => child.kind === "note").length}
              <button
                type="button"
                class="open"
                class:draggable={canEdit}
                onpointerdown={(event) => beginDrag(event, node, name, icon)}
                oncontextmenu={(event) => {
                  if (canEdit) event.preventDefault();
                }}
                onclick={() => onopenfolder(node.folder.id)}
              >
                <span class="glyph"><Icon name="folder" {icon} /></span>
                <span class="text">
                  <span class="name">{name}</span>
                  <span class="meta">{contentsSummary(childNotes, node.children.length - childNotes)}</span>
                </span>
                <span class="chevron"><Icon name="chevron" /></span>
              </button>
            {:else}
              <button
                type="button"
                class="open"
                class:draggable={canEdit}
                onpointerdown={(event) => beginDrag(event, node, name, icon)}
                oncontextmenu={(event) => {
                  if (canEdit) event.preventDefault();
                }}
                onclick={() => onopennote(node.note.id)}
              >
                <span class="glyph"><Icon name={node.note.kind === "base" ? "table" : "note"} {icon} /></span>
                <span class="text"><span class="name">{name}</span></span>
              </button>
            {/if}
            {#if canEdit}
              <button type="button" class="options" aria-label="Options for {name}" onclick={() => showOptions(node)}>
                <Icon name="more" />
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}

    {#if folder === undefined}
      <button type="button" class="trash-row" onclick={ontrash}>
        <span class="trash-icon" aria-hidden="true"><Icon name="trash" /></span>
        <span class="trash-label">Trash</span>
        {#if trashCount > 0}
          <span class="trash-count">{trashCount}</span>
        {/if}
        <span class="chevron" aria-hidden="true"><Icon name="chevron" /></span>
      </button>
    {/if}
  </div>
</div>

{#if drag.active !== undefined}
  <div
    class="drag-ghost"
    aria-hidden="true"
    style:width="{drag.active.width}px"
    style:transform="translate3d({drag.active.x - drag.active.offsetX}px, {drag.active.y - drag.active.offsetY}px, 0)"
  >
    <span class="glyph">
      <Icon name={drag.active.payload.item.kind === "folder" ? "folder" : "note"} icon={drag.active.payload.icon} />
    </span>
    <span class="name">{drag.active.payload.name}</span>
  </div>
{/if}

{#if canEdit}
  <footer class="toolbar">
    <button type="button" class="primary" onclick={onopenadd}>
      <Icon name="plus" />
      <span>New</span>
    </button>
  </footer>
{/if}

<style>
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 max(16px, env(safe-area-inset-right)) calc(24px + var(--toast-clearance, 0px))
      max(16px, env(safe-area-inset-left));
  }

  .crumbs {
    display: flex;
    align-items: center;
    gap: 2px;
    margin: 0 -4px 4px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .crumb {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
    max-width: 180px;
    padding: 0 8px;
    overflow: hidden;
    font-size: 1.4rem;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
    background: transparent;
  }

  button.crumb:active {
    background: var(--bg-2);
  }

  .crumb.current {
    display: inline-flex;
    align-items: center;
    color: var(--tx-2);
  }

  .sep {
    display: grid;
    flex: none;
    color: var(--tx-5);
  }

  .sep :global(svg) {
    width: 12px;
    height: 12px;
  }

  .title-row {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 2px 0 16px;
    padding: 0 4px;
  }

  .space-icon-btn {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    margin: -5px -5px -5px -5px;
    padding: 0;
    background: transparent;
    border-radius: 11px;
  }

  .space-icon-btn:active {
    background: var(--bg-2);
  }

  .folder-tile {
    display: grid;
    flex: none;
    place-items: center;
    width: 34px;
    height: 34px;
    color: var(--tx-2);
    background: var(--bg-2);
    border-radius: 9px;
  }

  .folder-tile :global(svg) {
    width: 18px;
    height: 18px;
  }

  .title-stack {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  h1 {
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
    font-size: 2.4rem;
    line-height: 1.2;
  }

  .overview-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    margin: 0;
    font-size: 1.3rem;
    color: var(--tx-4);
  }

  .overview-sections {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .search-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 44px;
    padding: 0 14px;
    font-size: 1.45rem;
    color: var(--tx-4);
    text-align: left;
    background: var(--bg-2);
    border-radius: 10px;
    -webkit-tap-highlight-color: transparent;
  }

  .search-bar:active {
    background: var(--bg-3);
  }

  .search-bar :global(svg) {
    width: 16px;
    height: 16px;
    flex: none;
  }

  .search-placeholder {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .list {
    margin: 0;
    padding: 0;
    overflow: hidden;
    list-style: none;
    background: var(--bg-2);
    border-radius: 12px;
  }

  .row {
    display: flex;
    align-items: center;
    transition:
      opacity 120ms ease,
      background 120ms ease;
  }

  .row + .row {
    border-top: 1px solid var(--bg-3);
  }

  .open {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 12px;
    min-width: 0;
    min-height: 56px;
    padding: 8px 8px 8px 14px;
    text-align: left;
    background: transparent;
    border-radius: 0;
  }

  .open:active,
  .options:active {
    background: var(--bg-3);
  }

  .glyph {
    display: grid;
    flex: none;
    place-items: center;
    width: 32px;
    height: 32px;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 8px;
  }

  .glyph :global(svg) {
    width: 18px;
    height: 18px;
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    line-height: 1.3;
  }

  .name,
  .meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    font-size: 1.6rem;
    font-weight: 500;
    color: var(--tx);
  }

  .meta {
    font-size: 1.3rem;
    color: var(--tx-3);
  }

  .chevron {
    color: var(--tx-4);
  }

  .options {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    margin-right: 6px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
  }

  .empty {
    padding: 32px 4px;
    text-align: center;
  }

  .empty p {
    margin: 0;
    font-size: 1.5rem;
    color: var(--tx-3);
  }

  .empty .hint {
    margin-top: 4px;
    font-size: 1.3rem;
    color: var(--tx-4);
  }

  .trash-row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 48px;
    margin-top: 8px;
    padding: 0 14px;
    font-size: 1.45rem;
    font-weight: 500;
    color: var(--tx-2);
    background: var(--bg-2);
    border-radius: 10px;
  }

  .trash-row:active {
    background: var(--bg-3);
  }

  .trash-icon {
    display: grid;
    place-items: center;
    color: var(--tx-3);
  }

  .trash-label {
    flex: 1;
    text-align: left;
  }

  .trash-count {
    padding: 2px 8px;
    font-size: 1.2rem;
    font-weight: 600;
    color: var(--tx-2);
    background: var(--bg-3);
    border-radius: 999px;
  }

  .toolbar {
    display: flex;
    flex: none;
    padding: 10px max(16px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
    background: var(--bg);
    border-top: 1px solid var(--bg-3);
  }

  .toolbar button {
    flex: 1;
    min-height: 44px;
  }

  .scroll.drag-active {
    touch-action: none;
  }

  .open.draggable {
    -webkit-touch-callout: none;
    user-select: none;
  }

  .row.dragging {
    opacity: 0.35;
  }

  .row.drop-target {
    background: var(--accent-tint);
    box-shadow: inset 0 0 0 2px var(--accent);
  }

  .crumb.drop-target {
    color: var(--accent-text);
    background: var(--accent-tint);
    border-radius: 8px;
    box-shadow: inset 0 0 0 1.5px var(--accent);
  }

  .drag-ghost {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 60;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    pointer-events: none;
    background: var(--bg-2);
    border: 1.5px solid var(--accent);
    border-radius: 14px;
    box-shadow: var(--shadow);
    opacity: 0.96;
  }
</style>

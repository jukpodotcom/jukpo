<!-- Hierarchical drag-and-drop Folders and Notes tree with guide lines, hover tools, sorting, and inline naming. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { FolderSummary, NoteKind, NoteSummary, TreeItem } from "../../bridge";
  import { createNoteSortPreference } from "../note-sort-preference.svelte";
  import type { SplitEdge } from "../split-layout";
  import { openModeForEvent, type OpenMode } from "../tabs";
  import { ancestorsOf, buildTree, isDescendant, noteDisplayTitle, noteSortOptions, type TreeNode } from "../tree";
  import { tooltip } from "../tooltip.svelte";
  import ContextMenu, { type MenuAction } from "./ContextMenu.svelte";
  import Icon from "./Icon.svelte";

  let {
    folders,
    notes,
    openNoteId,
    openFolderId,
    overviewOpen = false,
    canEdit,
    collapsedFolders,
    ontogglefolder,
    onexpandfolder,
    onopen,
    onopenfolder,
    oncreatenote,
    oncreatefolder,
    onrenamefolder,
    onpickicon,
    onmove,
    ondelete,
    onsplitnote,
    ondragnote,
    top,
  }: {
    folders: readonly FolderSummary[];
    notes: readonly NoteSummary[];
    openNoteId: string | undefined;
    openFolderId?: string;
    overviewOpen?: boolean;
    canEdit: boolean;
    collapsedFolders: ReadonlySet<string>;
    ontogglefolder: (folderId: string) => void;
    onexpandfolder: (folderId: string) => void;
    onopen: (noteId: string, mode: OpenMode) => void;
    onopenfolder?: (folderId: string) => void;
    oncreatenote: (parentId: string | null, kind?: NoteKind) => void;
    oncreatefolder: (parentId: string | null, name: string) => Promise<FolderSummary | undefined>;
    onrenamefolder: (folderId: string, name: string) => void;
    onpickicon: (item: TreeItem, current: string | null, at: { x: number; y: number }) => void;
    onmove: (item: TreeItem, parentId: string | null) => void;
    ondelete: (item: TreeItem) => void;
    onsplitnote?: (noteId: string, edge: SplitEdge) => void;
    ondragnote?: (noteId: string | undefined) => void;
    top?: Snippet;
  } = $props();

  const noteMime = "application/x-jukpo-note";

  const noteSort = createNoteSortPreference();
  const sort = $derived(noteSort.current);
  const sortLabel = $derived(noteSortOptions.find((option) => option.value === sort)?.label ?? "Name (A to Z)");
  const collapsed = $derived(collapsedFolders);
  let pickedFolderId = $state<string | null>(null);
  let naming = $state<{ parentId: string | null; name: string } | undefined>(undefined);

  $effect(() => {
    if ((overviewOpen && openFolderId === undefined) || openNoteId !== undefined) pickedFolderId = null;
  });
  let renaming = $state<{ folderId: string; name: string } | undefined>(undefined);
  let menu = $state<
    | {
        kind?: "add" | "sort";
        label: string;
        at: { x: number; y: number; edge?: "right" };
        trigger?: HTMLElement;
        actions: MenuAction[];
      }
    | undefined
  >(undefined);

  let dragging = $state.raw<TreeItem | undefined>(undefined);
  let dropTarget = $state<string | null | undefined>(undefined);
  let expandTimer: number | undefined;
  let expandingFolderId: string | undefined;

  const selectedFolderId = $derived(
    pickedFolderId !== null && folders.some((folder) => folder.id === pickedFolderId) ? pickedFolderId : null,
  );
  const tree = $derived(buildTree(folders, notes, sort));
  const createTargetId = $derived(
    openFolderId ?? selectedFolderId ?? notes.find((note) => note.id === openNoteId)?.parentId ?? null,
  );

  function toggleCollapsed(folderId: string): void {
    ontogglefolder(folderId);
  }

  function expandFolder(folderId: string): void {
    onexpandfolder(folderId);
  }

  function clearExpandTimer(): void {
    if (expandTimer !== undefined) {
      window.clearTimeout(expandTimer);
      expandTimer = undefined;
      expandingFolderId = undefined;
    }
  }

  $effect(() => () => clearExpandTimer());

  // Live demotion to Reader or a held Space closes open edit menus and cancels inline folder creation or renaming.
  $effect(() => {
    if (canEdit) return;
    menu = undefined;
    naming = undefined;
    renaming = undefined;
    dropTarget = undefined;
  });

  function focusInput(node: HTMLInputElement): void {
    node.focus();
    node.select();
  }

  function reveal(folderId: string | null): void {
    if (folderId === null) return;
    for (const id of ancestorsOf(folders, folderId)) {
      expandFolder(id);
    }
  }

  function startNewNote(parentId: string | null, kind?: NoteKind): void {
    reveal(parentId);
    oncreatenote(parentId, kind);
  }

  function startNewFolder(parentId: string | null): void {
    reveal(parentId);
    naming = { parentId, name: "" };
  }

  async function finishNewFolder(): Promise<void> {
    const pending = naming;
    naming = undefined;
    const trimmed = pending?.name.trim() ?? "";
    if (!canEdit || pending === undefined || trimmed.length === 0) return;
    const created = await oncreatefolder(pending.parentId, trimmed);
    if (created !== undefined) pickedFolderId = created.id;
  }

  function finishRenameFolder(): void {
    const pending = renaming;
    renaming = undefined;
    const trimmed = pending?.name.trim() ?? "";
    const previous = folders.find((folder) => folder.id === pending?.folderId)?.name;
    if (canEdit && pending !== undefined && trimmed.length > 0 && trimmed !== previous) {
      onrenamefolder(pending.folderId, trimmed);
    }
  }

  function folderActions(folder: FolderSummary): MenuAction[] {
    if (!canEdit) return [];
    return [
      { label: "New page", icon: "compose", run: () => startNewNote(folder.id) },
      { label: "New base", icon: "table", run: () => startNewNote(folder.id, "base") },
      { label: "New folder", icon: "folder-plus", run: () => startNewFolder(folder.id) },
      { label: "Rename", icon: "rename", run: () => (renaming = { folderId: folder.id, name: folder.name }) },
      {
        label: "Change icon…",
        icon: "shapes",
        run: (at) => onpickicon({ kind: "folder", id: folder.id }, folder.icon, at),
      },
      {
        label: "Delete",
        icon: "trash",
        destructive: true,
        run: () => ondelete({ kind: "folder", id: folder.id }),
      },
    ];
  }

  function noteActions(note: NoteSummary): MenuAction[] {
    const actions: MenuAction[] = [
      { label: "Open in new tab", icon: "new-tab", run: () => onopen(note.id, "new-tab") },
    ];
    if (onsplitnote !== undefined) {
      actions.push(
        { label: "Split right", icon: "split", run: () => onsplitnote(note.id, "right") },
        { label: "Split left", icon: "split", run: () => onsplitnote(note.id, "left") },
        { label: "Split down", icon: "split", run: () => onsplitnote(note.id, "bottom") },
        { label: "Split up", icon: "split", run: () => onsplitnote(note.id, "top") },
      );
    }
    if (canEdit) {
      actions.push(
        {
          label: "Change icon…",
          icon: "shapes",
          run: (at) => onpickicon({ kind: "note", id: note.id }, note.icon, at),
        },
        {
          label: "Delete",
          icon: "trash",
          destructive: true,
          run: () => ondelete({ kind: "note", id: note.id }),
        },
      );
    }
    return actions;
  }

  function currentParentOf(item: TreeItem): string | null {
    if (item.kind === "note") return notes.find((note) => note.id === item.id)?.parentId ?? null;
    return folders.find((folder) => folder.id === item.id)?.parentId ?? null;
  }

  function canDropInto(parentId: string | null): boolean {
    if (!canEdit || dragging === undefined) return false;
    if (currentParentOf(dragging) === parentId) return false;
    if (dragging.kind === "folder" && parentId !== null && isDescendant(folders, parentId, dragging.id)) {
      return false;
    }
    return true;
  }

  function handleDragStart(event: DragEvent, item: TreeItem): void {
    if (!canEdit && item.kind !== "note") return;
    dragging = item;
    menu = undefined;
    if (item.kind === "note") ondragnote?.(item.id);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      if (item.kind === "note") event.dataTransfer.setData(noteMime, item.id);
      else event.dataTransfer.setData("application/x-jukpo-folder", item.id);
    }
  }

  function handleDragOver(event: DragEvent, targetParentId: string | null, hoverFolderId?: string): void {
    if (dragging === undefined) return;
    event.stopPropagation();

    if (hoverFolderId !== expandingFolderId) {
      clearExpandTimer();
      if (hoverFolderId !== undefined && collapsed.has(hoverFolderId)) {
        expandingFolderId = hoverFolderId;
        expandTimer = window.setTimeout(() => {
          expandFolder(hoverFolderId);
          clearExpandTimer();
        }, 550);
      }
    }

    if (!canDropInto(targetParentId)) {
      dropTarget = undefined;
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    dropTarget = targetParentId;
  }

  function handleDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (dragging !== undefined && dropTarget !== undefined) {
      reveal(dropTarget);
      onmove({ kind: dragging.kind, id: dragging.id }, dropTarget);
    }
    dragging = undefined;
    dropTarget = undefined;
    ondragnote?.(undefined);
    clearExpandTimer();
  }

  function handleDragEnd(): void {
    dragging = undefined;
    dropTarget = undefined;
    ondragnote?.(undefined);
    clearExpandTimer();
  }

  function openAddMenu(event: MouseEvent & { currentTarget: HTMLButtonElement }): void {
    if (menu?.kind === "add") {
      menu = undefined;
      return;
    }
    const trigger = event.currentTarget;
    const { right, bottom } = trigger.getBoundingClientRect();
    menu = {
      kind: "add",
      label: "New",
      at: { x: right, y: bottom + 4, edge: "right" },
      trigger,
      actions: [
        { label: "New page", icon: "compose", run: () => startNewNote(createTargetId) },
        { label: "New base", icon: "table", run: () => startNewNote(createTargetId, "base") },
        { label: "New folder", icon: "folder-plus", run: () => startNewFolder(createTargetId) },
      ],
    };
  }

  function openSortMenu(event: MouseEvent & { currentTarget: HTMLButtonElement }): void {
    if (menu?.kind === "sort") {
      menu = undefined;
      return;
    }
    const trigger = event.currentTarget;
    const { right, bottom } = trigger.getBoundingClientRect();
    menu = {
      kind: "sort",
      label: "Sort pages",
      at: { x: right, y: bottom + 4, edge: "right" },
      trigger,
      actions: noteSortOptions.map((option) => ({
        label: option.label,
        checked: sort === option.value,
        dividerBefore: option.dividerBefore,
        run: () => noteSort.choose(option.value),
      })),
    };
  }
</script>

<div class="section">
  <span>Pages</span>
  {#if canEdit}
    <button
      type="button"
      class="icon"
      aria-label="New"
      aria-haspopup="menu"
      aria-expanded={menu?.kind === "add"}
      {@attach tooltip("New")}
      onclick={openAddMenu}
    >
      <Icon name="plus" />
    </button>
  {:else}
    <span class="view-only">View only</span>
  {/if}
  {#if notes.length > 1 || folders.length > 1}
    <button
      type="button"
      class="icon"
      aria-label="Sort pages"
      aria-haspopup="menu"
      aria-expanded={menu?.kind === "sort"}
      {@attach tooltip(() => `Sort: ${sortLabel}`)}
      onclick={openSortMenu}
    >
      <Icon name="sort" />
    </button>
  {/if}
</div>

{#if top !== undefined}
  {@render top()}
{/if}

<div
  class="tree"
  class:drop-top={dropTarget === null}
  role="group"
  aria-label="Folders and pages"
  ondragover={(event) => handleDragOver(event, null)}
  ondragleave={(event) => {
    const into = event.relatedTarget;
    if (!(into instanceof Node && event.currentTarget.contains(into))) {
      dropTarget = undefined;
    }
  }}
  ondrop={handleDrop}
>
  {#if tree.length === 0 && naming === undefined}
    <div class="empty">
      {#if canEdit}
        <button type="button" class="first new-note" onclick={() => startNewNote(null)}>
          <Icon name="plus" />
          <span>Write your first page</span>
        </button>
      {:else}
        <p>No pages in this space yet.</p>
      {/if}
    </div>
  {:else}
    {@render branch(tree, null, 0)}
  {/if}
</div>

{#snippet folderInput(depth: number)}
  {#if naming !== undefined}
    <li class="naming-item" style:--depth={depth}>
      <div class="row naming">
        <Icon name="folder" />
        <input
          use:focusInput
          type="text"
          aria-label="Folder name"
          placeholder="Folder name"
          bind:value={naming.name}
          onkeydown={(event) => {
            if (event.key === "Enter") void finishNewFolder();
            if (event.key === "Escape") {
              event.preventDefault();
              naming = undefined;
            }
          }}
          onblur={() => void finishNewFolder()}
        />
      </div>
    </li>
  {/if}
{/snippet}

{#snippet branch(nodes: readonly TreeNode[], parentId: string | null, depth: number)}
  <ul class:inside-folder={parentId !== null} style:--depth={Math.max(0, depth - 1)}>
    {#if naming?.parentId === parentId}
      {@render folderInput(depth)}
    {/if}
    {#each nodes as node (node.kind === "folder" ? `f:${node.folder.id}` : `n:${node.note.id}`)}
      {#if node.kind === "folder"}
        {@const folder = node.folder}
        {@const expanded = !collapsed.has(folder.id)}
        <li
          class="folder-item"
          style:--depth={depth}
          ondragover={(event) => handleDragOver(event, folder.id, folder.id)}
          ondrop={handleDrop}
        >
          {#if canEdit && renaming?.folderId === folder.id}
            <div class="row naming">
              <Icon name="folder" icon={folder.icon} />
              <input
                use:focusInput
                type="text"
                aria-label="Rename folder"
                bind:value={renaming.name}
                onkeydown={(event) => {
                  if (event.key === "Enter") finishRenameFolder();
                  if (event.key === "Escape") {
                    event.preventDefault();
                    renaming = undefined;
                  }
                }}
                onblur={finishRenameFolder}
              />
            </div>
          {:else}
            <button
              type="button"
              class="chevron-btn"
              aria-label={expanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
              aria-expanded={expanded}
              onclick={() => toggleCollapsed(folder.id)}
            >
              <span class="chevron" class:expanded><Icon name="chevron" /></span>
            </button>
            <button
              type="button"
              class="row folder"
              class:open={openFolderId === folder.id}
              class:selected={!overviewOpen && selectedFolderId === folder.id}
              class:drop-target={dropTarget === folder.id}
              aria-current={openFolderId === folder.id ? "page" : undefined}
              draggable={canEdit}
              ondragstart={(event) => handleDragStart(event, { kind: "folder", id: folder.id })}
              ondragend={handleDragEnd}
              onclick={() => {
                if (onopenfolder === undefined) {
                  toggleCollapsed(folder.id);
                } else {
                  expandFolder(folder.id);
                  onopenfolder(folder.id);
                }
                pickedFolderId = folder.id;
              }}
              onkeydown={(event) => {
                if (event.key === "F2" && canEdit) {
                  event.preventDefault();
                  renaming = { folderId: folder.id, name: folder.name };
                }
              }}
              oncontextmenu={(event) => {
                const actions = folderActions(folder);
                if (actions.length === 0) return;
                event.preventDefault();
                menu = { label: folder.name, at: { x: event.clientX, y: event.clientY }, actions };
              }}
            >
              <Icon name="folder" icon={folder.icon} />
              <span class="name">{folder.name}</span>
            </button>
            {#if canEdit}
              <span class="hover-tools">
                <button
                  type="button"
                  aria-label="New page in {folder.name}"
                  {@attach tooltip("New page")}
                  onclick={() => startNewNote(folder.id)}
                >
                  <Icon name="plus" />
                </button>
                <button
                  type="button"
                  aria-label="Options for {folder.name}"
                  {@attach tooltip("More")}
                  onclick={(event) => {
                    const { left, bottom } = event.currentTarget.getBoundingClientRect();
                    menu = { label: folder.name, at: { x: left, y: bottom + 4 }, actions: folderActions(folder) };
                  }}
                >
                  <Icon name="more" />
                </button>
              </span>
            {/if}
          {/if}
          {#if expanded && (node.children.length > 0 || naming?.parentId === folder.id)}
            {@render branch(node.children, folder.id, depth + 1)}
          {/if}
        </li>
      {:else}
        {@const note = node.note}
        {@const title = noteDisplayTitle(note.title)}
        <li class="note-item" style:--depth={depth}>
          <button
            type="button"
            class="row note"
            class:open={note.id === openNoteId}
            aria-current={note.id === openNoteId ? "page" : undefined}
            draggable={true}
            ondragstart={(event) => handleDragStart(event, { kind: "note", id: note.id })}
            ondragend={handleDragEnd}
            onclick={(event) => {
              pickedFolderId = null;
              onopen(note.id, openModeForEvent(event));
            }}
            onauxclick={(event) => {
              if (event.button === 1) {
                pickedFolderId = null;
                onopen(note.id, "new-tab");
              }
            }}
            oncontextmenu={(event) => {
              event.preventDefault();
              menu = { label: title, at: { x: event.clientX, y: event.clientY }, actions: noteActions(note) };
            }}
          >
            <Icon name={note.kind === "base" ? "table" : "note"} icon={note.icon} />
            <span class="name">{title}</span>
          </button>
          <span class="hover-tools">
            <button
              type="button"
              aria-label="Options for {title}"
              {@attach tooltip("More")}
              onclick={(event) => {
                const { left, bottom } = event.currentTarget.getBoundingClientRect();
                menu = { label: title, at: { x: left, y: bottom + 4 }, actions: noteActions(note) };
              }}
            >
              <Icon name="more" />
            </button>
          </span>
        </li>
      {/if}
    {/each}
  </ul>
{/snippet}

{#if menu !== undefined}
  <ContextMenu
    label={menu.label}
    at={menu.at}
    trigger={menu.trigger}
    actions={menu.actions}
    onclose={() => (menu = undefined)}
  />
{/if}

<style>
  .section {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px 0 0 8px;
  }

  .section > span:first-child {
    flex: 1;
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--tx-4);
  }

  .view-only {
    padding: 0 6px;
    font-size: 1.2rem;
    color: var(--tx-4);
    cursor: default;
  }

  .icon {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .icon:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .tree {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    border-radius: 6px;
  }

  .tree.drop-top {
    outline: 2px dashed var(--bg-5);
    outline-offset: -2px;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    position: relative;
  }

  .inside-folder {
    position: relative;
  }

  .inside-folder::before {
    content: "";
    position: absolute;
    top: 0;
    bottom: 2px;
    left: calc(16px + var(--depth) * 16px);
    border-left: 1px solid color-mix(in srgb, var(--bg-4) 55%, transparent);
  }

  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 5px 8px 5px calc(8px + var(--depth) * 16px);
    font-size: 1.3rem;
    text-align: left;
    color: var(--tx-2);
    background: none;
    border-radius: 6px;
  }

  .row.folder,
  .row.note {
    padding-left: calc(30px + var(--depth) * 16px);
  }

  .chevron-btn {
    position: absolute;
    top: 4px;
    left: calc(6px + var(--depth) * 16px);
    z-index: 1;
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    padding: 0;
    color: var(--tx-4);
    background: none;
    border-radius: 4px;
  }

  .chevron-btn:hover {
    color: var(--tx);
    background: color-mix(in srgb, var(--tx) 8%, transparent);
  }

  .row:hover {
    background: var(--bg-3);
  }

  .row.open {
    color: var(--tx);
    font-weight: 500;
    background: var(--bg-4);
  }

  .row.open :global(svg) {
    color: var(--accent-text);
  }

  .row.selected {
    color: var(--tx);
    box-shadow: inset 0 0 0 1px var(--bg-5);
  }

  .row.drop-target {
    color: var(--tx);
    background: var(--accent-tint);
    box-shadow: inset 0 0 0 1px var(--accent);
  }

  .row :global(svg) {
    color: var(--tx-4);
  }

  .chevron {
    display: grid;
    transition: transform 120ms;
  }

  .chevron.expanded {
    transform: rotate(90deg);
  }

  .name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .naming input {
    flex: 1;
    min-width: 0;
    margin: -3px 0;
    padding: 3px 6px;
    font-size: 1.3rem;
    border-radius: 6px;
  }

  .hover-tools {
    position: absolute;
    top: 3px;
    right: 2px;
    display: flex;
    visibility: hidden;
  }

  .row:hover + .hover-tools,
  .hover-tools:hover,
  .hover-tools:focus-within {
    visibility: visible;
  }

  .row:has(+ .hover-tools:hover),
  .row:has(+ .hover-tools:focus-within) {
    background: var(--bg-3);
  }

  .folder-item > .row:is(:hover, :has(+ .hover-tools:hover)) {
    padding-right: 52px;
  }

  .note-item > .row:is(:hover, :has(+ .hover-tools:hover)) {
    padding-right: 28px;
  }

  .hover-tools button {
    display: grid;
    place-items: center;
    padding: 4px;
    color: var(--tx-4);
    background: none;
    border-radius: 5px;
  }

  .hover-tools button:hover {
    color: var(--tx);
    background: var(--bg-4);
  }

  .empty {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 2px 0;
  }

  .empty p {
    margin: 0;
    padding: 2px 8px 0;
    font-size: 1.2rem;
    color: var(--tx-4);
  }

  .first {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 8px;
    font-size: 1.3rem;
    line-height: 1.3;
    text-align: left;
    color: var(--tx-2);
    font-weight: 500;
    background: none;
    border-radius: 6px;
  }

  .first :global(svg) {
    color: var(--tx-3);
  }

  .first:hover {
    color: var(--tx);
    background: var(--bg-3);
  }
</style>

<!-- Mobile pane listing one level of a Space's Folders and Notes, with a breadcrumb up the tree and touch actions. -->
<script lang="ts">
  import type { FolderSummary, NoteSummary, SpaceSummary, TreeItem } from "../../bridge";
  import { ancestorsOf, buildTree, contentsSummary, folderContents, noteDisplayTitle, type TreeNode } from "../tree";
  import Icon from "./Icon.svelte";
  import MobileBar from "./MobileBar.svelte";

  let {
    space,
    folders,
    notes,
    folder,
    canEdit,
    back,
    onopenfolder,
    onopennote,
    oncreatenote,
    oncreatefolder,
    onitemoptions,
    onspaceoptions,
  }: {
    space: SpaceSummary;
    folders: readonly FolderSummary[];
    notes: readonly NoteSummary[];
    folder: FolderSummary | undefined;
    canEdit: boolean;
    back: { to: string; onclick: () => void };
    onopenfolder: (folderId: string | null) => void;
    onopennote: (noteId: string) => void;
    oncreatenote: () => void;
    oncreatefolder: () => void;
    onitemoptions: (item: TreeItem, name: string, icon: string | null) => void;
    onspaceoptions: (() => void) | undefined;
  } = $props();

  const title = $derived(folder?.name ?? space.name);
  const nodes = $derived(folderContents(buildTree(folders, notes), folder?.id ?? null) ?? []);
  const crumbs = $derived(
    folder === undefined
      ? []
      : ancestorsOf(folders, folder.parentId).flatMap((id) => folders.filter((candidate) => candidate.id === id)),
  );

  let scrollEl = $state<HTMLDivElement | undefined>(undefined);

  $effect(() => {
    void space.id;
    void folder?.id;
    if (scrollEl !== undefined) scrollEl.scrollTop = 0;
  });

  function showOptions(node: TreeNode): void {
    if (node.kind === "folder") {
      onitemoptions({ kind: "folder", id: node.folder.id }, node.folder.name, node.folder.icon);
    } else {
      onitemoptions({ kind: "note", id: node.note.id }, noteDisplayTitle(node.note.title), node.note.icon);
    }
  }
</script>

<MobileBar {back}>
  {#if onspaceoptions !== undefined}
    <button type="button" aria-label="Space options" title="Space options" onclick={onspaceoptions}>
      <Icon name="more" />
    </button>
  {/if}
</MobileBar>

<div class="scroll" bind:this={scrollEl}>
  {#if folder !== undefined}
    <nav class="crumbs" aria-label="Folder path">
      <button type="button" class="crumb" onclick={() => onopenfolder(null)}>{space.name}</button>
      {#each crumbs as crumb (crumb.id)}
        <span class="sep" aria-hidden="true"><Icon name="chevron" /></span>
        <button type="button" class="crumb" onclick={() => onopenfolder(crumb.id)}>{crumb.name}</button>
      {/each}
      <span class="sep" aria-hidden="true"><Icon name="chevron" /></span>
      <span class="crumb current" aria-current="location">{folder.name}</span>
    </nav>
  {/if}

  <h1>{title}</h1>
  {#if !canEdit}
    <p class="view-only">View only</p>
  {/if}

  {#if nodes.length === 0}
    <div class="empty">
      <p>Nothing in {title} yet.</p>
      {#if canEdit}
        <p class="hint">Add a note or a folder below.</p>
      {/if}
    </div>
  {:else}
    <ul class="list" aria-label="Folders and notes in {title}">
      {#each nodes as node (node.kind === "folder" ? `f:${node.folder.id}` : `n:${node.note.id}`)}
        {@const name = node.kind === "folder" ? node.folder.name : noteDisplayTitle(node.note.title)}
        {@const icon = node.kind === "folder" ? node.folder.icon : node.note.icon}
        <li class="row">
          {#if node.kind === "folder"}
            {@const childNotes = node.children.filter((child) => child.kind === "note").length}
            <button type="button" class="open" onclick={() => onopenfolder(node.folder.id)}>
              <span class="glyph"><Icon name="folder" {icon} /></span>
              <span class="text">
                <span class="name">{name}</span>
                <span class="meta">{contentsSummary(childNotes, node.children.length - childNotes)}</span>
              </span>
              <span class="chevron"><Icon name="chevron" /></span>
            </button>
          {:else}
            <button type="button" class="open" onclick={() => onopennote(node.note.id)}>
              <span class="glyph"><Icon name="note" {icon} /></span>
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
</div>

{#if canEdit}
  <footer class="toolbar">
    <button type="button" class="secondary" onclick={oncreatefolder}>
      <Icon name="folder-plus" />
      <span>New folder</span>
    </button>
    <button type="button" class="primary" onclick={oncreatenote}>
      <Icon name="compose" />
      <span>New note</span>
    </button>
  </footer>
{/if}

<style>
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 max(16px, env(safe-area-inset-right)) 24px max(16px, env(safe-area-inset-left));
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
    flex: none;
    min-height: 44px;
    max-width: 180px;
    padding: 0 6px;
    overflow: hidden;
    font-size: 14px;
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

  h1 {
    margin: 0 0 14px;
    padding: 0 4px;
    overflow-wrap: anywhere;
    font-size: 28px;
  }

  .view-only {
    margin: -8px 4px 14px;
    font-size: 13px;
    color: var(--tx-4);
  }

  .list {
    margin: 0;
    padding: 0;
    overflow: hidden;
    list-style: none;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 14px;
  }

  .row {
    display: flex;
    align-items: center;
  }

  .row + .row {
    border-top: 1px solid var(--bg-4);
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
    font-size: 16px;
    font-weight: 500;
    color: var(--tx);
  }

  .meta {
    font-size: 13px;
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
    font-size: 15px;
    color: var(--tx-3);
  }

  .empty .hint {
    margin-top: 4px;
    font-size: 13px;
    color: var(--tx-4);
  }

  .toolbar {
    display: grid;
    flex: none;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    padding: 10px max(16px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
    background: var(--bg);
    border-top: 1px solid var(--bg-4);
  }

  .toolbar button {
    min-height: 48px;
  }
</style>

<!-- Space overview pseudo-page: Space identity, inline search trigger, recent pages, and folder/page directory. -->
<script lang="ts">
  import type { Account, FolderSummary, NoteSummary, SpaceRole, SpaceSummary } from "../../bridge";
  import { openModeForEvent, type OpenMode } from "../tabs";
  import { ancestorsOf, noteDisplayTitle } from "../tree";
  import Icon from "./Icon.svelte";
  import SpaceTile from "./SpaceTile.svelte";

  let {
    account,
    space,
    folders,
    notes,
    canEdit,
    onopen,
    oncreatenote,
    onsearch,
    oneditspace,
  }: {
    account: Account;
    space: SpaceSummary;
    folders: readonly FolderSummary[];
    notes: readonly NoteSummary[];
    canEdit: boolean;
    onopen: (noteId: string, mode: OpenMode) => void;
    oncreatenote: (parentId: string | null) => void;
    onsearch: () => void;
    oneditspace: () => void;
  } = $props();

  const searchKeys = document.documentElement.dataset.platform === "mac" ? "⌘K" : "Ctrl+K";
  const roleLabels: Record<SpaceRole, string> = { owner: "Owner", editor: "Editor", reader: "Reader" };

  let now = $state(Date.now());

  $effect(() => {
    const timer = window.setInterval(() => {
      now = Date.now();
    }, 30_000);
    return () => window.clearInterval(timer);
  });

  const recentNotes = $derived([...notes].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6));
  const rootFolders = $derived(
    folders.filter((folder) => folder.parentId === null).sort((a, b) => a.name.localeCompare(b.name)),
  );
  const rootNotes = $derived(
    notes
      .filter((note) => note.parentId === null)
      .sort((a, b) => noteDisplayTitle(a.title).localeCompare(noteDisplayTitle(b.title))),
  );

  const folderById = $derived(new Map(folders.map((folder) => [folder.id, folder])));

  function folderPath(parentId: string | null): string | undefined {
    if (parentId === null) return undefined;
    const names = ancestorsOf(folders, parentId)
      .map((id) => folderById.get(id)?.name)
      .filter((name): name is string => name !== undefined);
    return names.length > 0 ? names.join(" / ") : undefined;
  }

  function folderPageCount(folderId: string): number {
    return notes.filter((note) => note.parentId !== null && ancestorsOf(folders, note.parentId).includes(folderId))
      .length;
  }

  function formatEdited(timestamp: number, current: number): string {
    const deltaSeconds = Math.max(0, Math.floor((current - timestamp) / 1000));
    if (deltaSeconds < 60) return "Just now";
    const minutes = Math.floor(deltaSeconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  function openFromClick(event: MouseEvent, noteId: string): void {
    if (event.button !== 0 && event.button !== 1) return;
    if (event.button === 1) event.preventDefault();
    onopen(noteId, openModeForEvent(event));
  }
</script>

<article class="overview" aria-label="{space.name} overview">
  <header class="hero">
    <div class="identity">
      <SpaceTile name={space.name} color={space.color} icon={space.icon} size={40} />
      <div class="titles">
        <h1>{space.name}</h1>
        <p class="meta">
          <span>{account.serverName}</span>
          <span aria-hidden="true">·</span>
          <span>{notes.length} {notes.length === 1 ? "page" : "pages"}</span>
          {#if folders.length > 0}
            <span aria-hidden="true">·</span>
            <span>{folders.length} {folders.length === 1 ? "folder" : "folders"}</span>
          {/if}
          <span aria-hidden="true">·</span>
          <span>{roleLabels[space.role]}</span>
        </p>
      </div>
    </div>
    <div class="actions">
      {#if canEdit}
        <button type="button" class="action primary-action" onclick={() => oncreatenote(null)}>
          <Icon name="compose" />
          <span>New page</span>
        </button>
      {/if}
      {#if space.role === "owner"}
        <button type="button" class="action" onclick={oneditspace}>
          <Icon name="settings" />
          <span>Space settings</span>
        </button>
      {/if}
    </div>
  </header>

  <button type="button" class="search-bar" aria-label="Search in {space.name}" onclick={onsearch}>
    <Icon name="search" />
    <span class="search-placeholder">Search pages in {space.name}…</span>
    <kbd>{searchKeys}</kbd>
  </button>

  {#if notes.length === 0 && folders.length === 0}
    <div class="empty">
      <p>No pages in {space.name} yet.</p>
      {#if canEdit}
        <button type="button" class="action primary-action" onclick={() => oncreatenote(null)}>
          <Icon name="compose" />
          <span>Create your first page</span>
        </button>
      {/if}
    </div>
  {:else}
    {#if recentNotes.length > 0}
      <section class="block" aria-labelledby="overview-recent-heading">
        <h2 id="overview-recent-heading">Recent pages</h2>
        <ul class="page-list">
          {#each recentNotes as note (note.id)}
            {@const path = folderPath(note.parentId)}
            <li>
              <button
                type="button"
                class="page-row"
                onclick={(event) => openFromClick(event, note.id)}
                onauxclick={(event) => openFromClick(event, note.id)}
              >
                <span class="page-icon"><Icon name="note" icon={note.icon} /></span>
                <span class="page-main">
                  <span class="page-title">{noteDisplayTitle(note.title)}</span>
                  {#if path !== undefined}
                    <span class="page-path">{path}</span>
                  {/if}
                </span>
                <span class="page-time">{formatEdited(note.updatedAt, now)}</span>
              </button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if rootFolders.length > 0}
      <section class="block" aria-labelledby="overview-folders-heading">
        <h2 id="overview-folders-heading">Folders</h2>
        <ul class="folder-grid">
          {#each rootFolders as folder (folder.id)}
            {@const count = folderPageCount(folder.id)}
            <li class="folder-card">
              <span class="folder-icon"><Icon name="folder" icon={folder.icon} /></span>
              <span class="folder-name">{folder.name}</span>
              <span class="folder-count">{count} {count === 1 ? "page" : "pages"}</span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if rootNotes.length > 0}
      <section class="block" aria-labelledby="overview-pages-heading">
        <h2 id="overview-pages-heading">Top-level pages</h2>
        <ul class="page-list">
          {#each rootNotes as note (note.id)}
            <li>
              <button
                type="button"
                class="page-row"
                onclick={(event) => openFromClick(event, note.id)}
                onauxclick={(event) => openFromClick(event, note.id)}
              >
                <span class="page-icon"><Icon name="note" icon={note.icon} /></span>
                <span class="page-main">
                  <span class="page-title">{noteDisplayTitle(note.title)}</span>
                </span>
                <span class="page-time">{formatEdited(note.updatedAt, now)}</span>
              </button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  {/if}
</article>

<style>
  .overview {
    display: flex;
    flex-direction: column;
    gap: 24px;
    padding: 20px 0 48px;
  }

  .hero {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }

  .identity {
    display: flex;
    align-items: center;
    gap: 14px;
    min-width: 0;
  }

  .titles {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  h1 {
    margin: 0;
    font-size: 28px;
    font-weight: 700;
    line-height: 1.2;
    letter-spacing: -0.02em;
    color: var(--tx);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: 13px;
    color: var(--tx-3);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .action {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    font-size: 13px;
    font-weight: 500;
    color: var(--tx-2);
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 7px;
  }

  .action:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .primary-action {
    color: var(--on-accent);
    background: var(--accent);
    border-color: transparent;
  }

  .primary-action:hover {
    color: var(--on-accent);
    background: var(--accent-hover);
  }

  .search-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 40px;
    padding: 0 12px;
    font-size: 14px;
    color: var(--tx-4);
    text-align: left;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 9px;
  }

  .search-bar:hover {
    color: var(--tx-3);
    border-color: var(--bg-5);
  }

  .search-placeholder {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  kbd {
    flex: none;
    padding: 2px 6px;
    font-family: inherit;
    font-size: 11px;
    color: var(--tx-4);
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 5px;
  }

  .block {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  h2 {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--tx-4);
  }

  .page-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .page-row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 8px 10px;
    font-size: 14px;
    color: var(--tx);
    text-align: left;
    background: none;
    border-radius: 8px;
  }

  .page-row:hover {
    background: var(--bg-2);
  }

  .page-icon {
    display: grid;
    flex: none;
    place-items: center;
    color: var(--tx-3);
  }

  .page-row:hover .page-icon {
    color: var(--accent-text);
  }

  .page-main {
    display: flex;
    flex: 1;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }

  .page-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
  }

  .page-path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    color: var(--tx-4);
  }

  .page-time {
    flex: none;
    font-size: 12px;
    color: var(--tx-4);
  }

  .folder-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(180px, 100%), 1fr));
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .folder-card {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 10px 12px;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 8px;
  }

  .folder-icon {
    display: grid;
    flex: none;
    place-items: center;
    color: var(--tx-3);
  }

  .folder-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13.5px;
    font-weight: 500;
    color: var(--tx);
  }

  .folder-count {
    flex: none;
    font-size: 11.5px;
    color: var(--tx-4);
  }

  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 40px 16px;
    color: var(--tx-3);
    background: var(--bg-2);
    border-radius: 10px;
  }

  .empty p {
    margin: 0;
    font-size: 14px;
  }
</style>

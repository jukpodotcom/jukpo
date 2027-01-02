<!-- Desktop Space and Folder overview with scoped search, README card, task rollup, and directory. -->
<script lang="ts">
  import type { Account, Bridge, FolderSummary, NoteSummary, SpaceSummary } from "../../bridge";
  import { formatEdited, roleLabels } from "../format";
  import { spaceCapabilities } from "../space-access";
  import type { OpenNotes } from "../open-notes";
  import { openModeForEvent, type OpenMode } from "../tabs";
  import { ancestorsOf, findReadme, noteDisplayTitle, subtreeFolderCount, subtreeNotes } from "../tree";
  import Icon from "./Icon.svelte";
  import OverviewReadmeCard from "./OverviewReadmeCard.svelte";
  import OverviewTasksSection from "./OverviewTasksSection.svelte";
  import type { SpaceAction } from "./space-actions";
  import SpaceTile from "./SpaceTile.svelte";

  let {
    accountId,
    account,
    space,
    folder,
    folders,
    notes,
    openNotes,
    bridge,
    tasksVersion,
    onopen,
    onopenfolder,
    oncreatenote,
    oncreatefolder,
    onsearch,
    onspaceaction,
    onerror,
  }: {
    accountId: string;
    account: Account;
    space: SpaceSummary;
    folder?: FolderSummary;
    folders: readonly FolderSummary[];
    notes: readonly NoteSummary[];
    openNotes: OpenNotes;
    bridge: Pick<Bridge, "attachments" | "index" | "web" | "onWorkspaceEvent">;
    tasksVersion: number;
    onopen: (noteId: string, mode: OpenMode) => void;
    onopenfolder: (folderId: string) => void;
    oncreatenote: (parentId: string | null, title?: string) => void;
    oncreatefolder: (parentId: string | null, name: string) => Promise<FolderSummary | undefined>;
    onsearch: () => void;
    onspaceaction: (action: SpaceAction) => void;
    onerror: (error: unknown) => void;
  } = $props();

  const can = $derived(spaceCapabilities(space));
  let now = $state(Date.now());
  let creatingFolder = $state(false);
  let newFolderName = $state("");

  $effect(() => {
    void space.id;
    void folder?.id;
    creatingFolder = false;
    newFolderName = "";
  });

  $effect(() => {
    const timer = window.setInterval(() => {
      now = Date.now();
    }, 30_000);
    return () => window.clearInterval(timer);
  });

  const parentId = $derived(folder?.id ?? null);
  const scopedNotes = $derived(subtreeNotes(notes, folders, parentId));
  const folderById = $derived(new Map(folders.map((item) => [item.id, item])));

  const readme = $derived(findReadme(notes, parentId));
  const recentNotes = $derived([...scopedNotes].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6));
  const childFolders = $derived(
    folders.filter((item) => item.parentId === parentId).sort((a, b) => a.name.localeCompare(b.name)),
  );
  const directNotes = $derived(
    notes
      .filter((note) => note.parentId === parentId)
      .sort((a, b) => noteDisplayTitle(a.title).localeCompare(noteDisplayTitle(b.title))),
  );
  const subfolderCount = $derived(subtreeFolderCount(folders, parentId));

  const showRecent = $derived(
    recentNotes.length > 0 && (scopedNotes.length > directNotes.length || scopedNotes.length > 6),
  );

  const overviewName = $derived(folder?.name ?? space.name);

  function focusInput(node: HTMLInputElement): void {
    node.focus();
  }

  async function submitNewFolder(): Promise<void> {
    if (!creatingFolder) return;
    const trimmed = newFolderName.trim();
    creatingFolder = false;
    newFolderName = "";
    if (trimmed.length === 0) return;
    await oncreatefolder(parentId, trimmed);
  }

  function folderPath(noteParentId: string | null): string | undefined {
    if (noteParentId === null || noteParentId === parentId) return undefined;
    const chain = ancestorsOf(folders, noteParentId);
    const relative = parentId === null ? chain : chain.slice(chain.indexOf(parentId) + 1);
    const names = relative.map((id) => folderById.get(id)?.name).filter((name): name is string => name !== undefined);
    return names.length > 0 ? names.join(" / ") : undefined;
  }

  function folderPageCount(folderId: string): number {
    return subtreeNotes(notes, folders, folderId).length;
  }

  function openFromClick(event: MouseEvent, noteId: string): void {
    if (event.button !== 0 && event.button !== 1) return;
    if (event.button === 1) event.preventDefault();
    onopen(noteId, openModeForEvent(event));
  }
</script>

<article class="overview" aria-label="{overviewName} overview">
  <header class="hero">
    <div class="identity">
      {#if folder !== undefined}
        <span class="folder-badge" aria-hidden="true">
          <Icon name="folder" icon={folder.icon} />
        </span>
      {:else}
        <SpaceTile name={space.name} color={space.color} icon={space.icon} size={34} />
      {/if}
      <div class="titles">
        <h1>{overviewName}</h1>
        <p class="meta">
          <span>{folder !== undefined ? space.name : account.serverName}</span>
          <span aria-hidden="true">·</span>
          <span>{scopedNotes.length} {scopedNotes.length === 1 ? "page" : "pages"}</span>
          {#if subfolderCount > 0}
            <span aria-hidden="true">·</span>
            <span>{subfolderCount} {subfolderCount === 1 ? "folder" : "folders"}</span>
          {/if}
          {#if folder === undefined}
            <span aria-hidden="true">·</span>
            <span>{roleLabels[space.role]}</span>
          {/if}
        </p>
      </div>
    </div>
    <div class="actions">
      {#if can.canEdit}
        <button type="button" class="action primary-action" onclick={() => oncreatenote(parentId)}>
          <Icon name="compose" />
          <span>New page</span>
        </button>
        <button
          type="button"
          class="action"
          onclick={() => {
            creatingFolder = true;
            newFolderName = "";
          }}
        >
          <Icon name="folder-plus" />
          <span>New folder</span>
        </button>
        {#if readme === undefined}
          <button type="button" class="action" onclick={() => oncreatenote(parentId, "README")}>
            <Icon name="plus" />
            <span>Add README</span>
          </button>
        {/if}
      {/if}
      {#if folder === undefined && can.canViewMembers}
        <button type="button" class="action" onclick={() => onspaceaction("share")}>
          <Icon name="users" />
          <span>{can.canManageSpace ? "Share" : "Members"}</span>
        </button>
      {/if}
      {#if folder === undefined && can.canManageSpace}
        <button type="button" class="action" onclick={() => onspaceaction("edit")}>
          <Icon name="settings" />
          <span>Space settings</span>
        </button>
      {/if}
    </div>
  </header>

  {#if creatingFolder}
    <form
      class="new-folder-bar"
      onsubmit={(event) => {
        event.preventDefault();
        void submitNewFolder();
      }}
    >
      <Icon name="folder" />
      <input
        use:focusInput
        type="text"
        aria-label={folder === undefined ? "New folder name" : "New subfolder name"}
        placeholder="Folder name…"
        bind:value={newFolderName}
        onkeydown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            creatingFolder = false;
            newFolderName = "";
          }
        }}
        onblur={() => void submitNewFolder()}
      />
    </form>
  {/if}

  <button type="button" class="search-bar" aria-label="Search in {overviewName}" onclick={onsearch}>
    <Icon name="search" />
    <span class="search-placeholder">Search pages in {overviewName}…</span>
  </button>

  {#if scopedNotes.length === 0 && childFolders.length === 0}
    <div class="empty">
      <p>No pages in {overviewName} yet.</p>
      {#if can.canEdit}
        <button type="button" class="action primary-action" onclick={() => oncreatenote(parentId)}>
          <Icon name="compose" />
          <span>Create your first page</span>
        </button>
      {/if}
    </div>
  {:else}
    {#if readme !== undefined}
      <OverviewReadmeCard
        {accountId}
        spaceId={space.id}
        {readme}
        {notes}
        {folders}
        {openNotes}
        {bridge}
        canEdit={can.canEdit}
        layout="desktop"
        {onopen}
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
      canEdit={can.canEdit}
      {tasksVersion}
      layout="desktop"
      {onopen}
      {onerror}
    />

    {#if showRecent}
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

    {#if childFolders.length > 0}
      <section class="block" aria-labelledby="overview-folders-heading">
        <h2 id="overview-folders-heading">{folder === undefined ? "Folders" : "Subfolders"}</h2>
        <ul class="folder-grid">
          {#each childFolders as child (child.id)}
            {@const count = folderPageCount(child.id)}
            <li>
              <button type="button" class="folder-card" onclick={() => onopenfolder(child.id)}>
                <span class="folder-icon"><Icon name="folder" icon={child.icon} /></span>
                <span class="folder-name">{child.name}</span>
                <span class="folder-count">{count} {count === 1 ? "page" : "pages"}</span>
              </button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if directNotes.length > 0}
      <section class="block" aria-labelledby="overview-pages-heading">
        <h2 id="overview-pages-heading">{folder === undefined ? "Top-level pages" : "Pages"}</h2>
        <ul class="page-list">
          {#each directNotes as note (note.id)}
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
    gap: 20px;
    padding: 16px 0 40px;
  }

  .hero {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .identity {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  .folder-badge {
    display: grid;
    flex: none;
    place-items: center;
    width: 34px;
    height: 34px;
    color: var(--tx-2);
    background: var(--bg-2);
    border-radius: 8px;
  }

  .folder-badge :global(svg) {
    width: 17px;
    height: 17px;
  }

  .titles {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  h1 {
    margin: 0;
    font-size: 2.1rem;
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
    gap: 5px;
    margin: 0;
    font-size: 1.2rem;
    color: var(--tx-3);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .action {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 9px;
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--tx-2);
    background: var(--bg-2);
    border-radius: 6px;
  }

  .action:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .primary-action {
    font-weight: 600;
    color: var(--on-accent);
    background: var(--accent);
  }

  .primary-action:hover {
    color: var(--on-accent);
    background: var(--accent-hover);
  }

  .search-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: 32px;
    padding: 0 10px;
    font-size: 1.25rem;
    color: var(--tx-4);
    text-align: left;
    background: var(--bg-2);
    border-radius: 7px;
  }

  .search-bar:hover {
    color: var(--tx-3);
    background: var(--bg-3);
  }

  .search-placeholder {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .new-folder-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 10px;
    color: var(--tx-3);
    background: var(--bg-2);
    border-radius: 7px;
  }

  .new-folder-bar input {
    flex: 1;
    min-width: 0;
    padding: 4px 0;
    font-size: 1.3rem;
    color: var(--tx);
    background: transparent;
    border: none;
    outline: none;
  }

  .block {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  h2 {
    margin: 0;
    font-size: 1.15rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--tx-4);
  }

  .page-list {
    display: flex;
    flex-direction: column;
    gap: 1px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .page-row {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    padding: 6px 8px;
    font-size: 1.3rem;
    color: var(--tx);
    text-align: left;
    background: none;
    border-radius: 7px;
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
    font-size: 1.15rem;
    color: var(--tx-4);
  }

  .page-time {
    flex: none;
    font-size: 1.15rem;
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
    width: 100%;
    min-width: 0;
    padding: 7px 10px;
    text-align: left;
    background: var(--bg-2);
    border-radius: 7px;
  }

  .folder-card:hover {
    background: var(--bg-3);
  }

  .folder-icon {
    display: grid;
    flex: none;
    place-items: center;
    color: var(--tx-3);
  }

  .folder-card:hover .folder-icon {
    color: var(--accent-text);
  }

  .folder-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 1.25rem;
    font-weight: 500;
    color: var(--tx);
  }

  .folder-count {
    flex: none;
    font-size: 1.1rem;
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
    font-size: 1.4rem;
  }
</style>

<!-- Space and Folder overview pseudo-page: identity header, search trigger, README card, interactive task rollup, and directory. -->
<script lang="ts">
  import { onDestroy } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import type { Account, Bridge, FolderSummary, NoteSummary, SpaceRole, SpaceSummary, SpaceTask } from "../../bridge";
  import type { OpenNotes } from "../open-notes";
  import { openModeForEvent, type OpenMode } from "../tabs";
  import { ancestorsOf, findReadme, noteDisplayTitle } from "../tree";
  import Icon from "./Icon.svelte";
  import NoteEditor from "./NoteEditor.svelte";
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
    canEdit,
    tasksVersion,
    onopen,
    onopenfolder,
    oncreatenote,
    oncreatefolder,
    onsearch,
    oneditspace,
    onerror,
  }: {
    accountId: string;
    account: Account;
    space: SpaceSummary;
    folder?: FolderSummary;
    folders: readonly FolderSummary[];
    notes: readonly NoteSummary[];
    openNotes: OpenNotes;
    bridge: Pick<Bridge, "attachments" | "web" | "workspace">;
    canEdit: boolean;
    tasksVersion: number;
    onopen: (noteId: string, mode: OpenMode) => void;
    onopenfolder: (folderId: string) => void;
    oncreatenote: (parentId: string | null, title?: string) => void;
    oncreatefolder: (parentId: string | null, name: string) => Promise<FolderSummary | undefined>;
    onsearch: () => void;
    oneditspace: () => void;
    onerror: (error: unknown) => void;
  } = $props();

  const roleLabels: Record<SpaceRole, string> = { owner: "Owner", editor: "Editor", reader: "Reader" };
  const README_CLAMP_PX = 320;
  const OPEN_TASK_LIMIT = 8;

  let now = $state(Date.now());
  let spaceTasks = $state.raw<readonly SpaceTask[]>([]);
  let showCompleted = $state(false);
  let showAllOpen = $state(false);
  let readmeBodyEl = $state<HTMLDivElement | undefined>(undefined);
  let readmeExpanded = $state(false);
  let readmeOverflows = $state(false);
  let creatingFolder = $state(false);
  let newFolderName = $state("");
  const togglingKeys = new SvelteSet<string>();
  let tasksLoadSeq = 0;
  let unmounted = false;

  onDestroy(() => {
    unmounted = true;
    tasksLoadSeq++;
  });

  $effect(() => {
    void space.id;
    void folder?.id;
    showCompleted = false;
    showAllOpen = false;
    readmeExpanded = false;
    creatingFolder = false;
    newFolderName = "";
  });

  $effect(() => {
    void readme?.id;
    readmeExpanded = false;
  });

  $effect(() => {
    const el = readmeBodyEl;
    if (el == null) {
      readmeOverflows = false;
      return;
    }
    const measure = () => {
      readmeOverflows = el.scrollHeight > README_CLAMP_PX;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  });

  $effect(() => {
    const timer = window.setInterval(() => {
      now = Date.now();
    }, 30_000);
    return () => window.clearInterval(timer);
  });

  $effect(() => {
    const targetSpaceId = space.id;
    void tasksVersion;
    const seq = ++tasksLoadSeq;
    void openNotes
      .flushAll()
      .catch(() => undefined)
      .then(() => bridge.workspace.listTasks(targetSpaceId))
      .then((loaded) => {
        if (!unmounted && seq === tasksLoadSeq && targetSpaceId === space.id) spaceTasks = loaded;
      })
      .catch((error: unknown) => {
        if (!unmounted && seq === tasksLoadSeq && targetSpaceId === space.id) onerror(error);
      });
    return () => {
      tasksLoadSeq++;
    };
  });

  const parentId = $derived(folder?.id ?? null);
  const scopedNotes = $derived(
    folder === undefined
      ? notes
      : notes.filter((note) => note.parentId !== null && ancestorsOf(folders, note.parentId).includes(folder.id)),
  );
  const scopedNoteIds = $derived(new Set(scopedNotes.map((note) => note.id)));
  const noteById = $derived(new Map(notes.map((note) => [note.id, note])));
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
  const subfolderCount = $derived(
    folder === undefined
      ? folders.length
      : folders.filter((item) => item.parentId !== null && ancestorsOf(folders, item.parentId).includes(folder.id))
          .length,
  );

  const scopedTasks = $derived(spaceTasks.filter((task) => scopedNoteIds.has(task.noteId)));
  const openTasks = $derived(scopedTasks.filter((task) => !task.checked));
  const doneTasks = $derived(scopedTasks.filter((task) => task.checked));
  const shownOpenTasks = $derived(showAllOpen ? openTasks : openTasks.slice(0, OPEN_TASK_LIMIT));
  const hiddenOpenCount = $derived(openTasks.length - shownOpenTasks.length);
  const visibleTasks = $derived(showCompleted ? [...shownOpenTasks, ...doneTasks] : shownOpenTasks);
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

  function taskKey(task: Pick<SpaceTask, "noteId" | "index">): string {
    return `${task.noteId}:${task.index}`;
  }

  async function toggleTask(task: SpaceTask): Promise<void> {
    if (!canEdit) return;
    const key = taskKey(task);
    if (togglingKeys.has(key)) return;
    const targetSpaceId = space.id;
    tasksLoadSeq++;
    const nextChecked = !task.checked;
    togglingKeys.add(key);
    spaceTasks = spaceTasks.map((item) => (taskKey(item) === key ? { ...item, checked: nextChecked } : item));
    const titleOf = (noteId: string): string | undefined => {
      const target = noteById.get(noteId);
      return target === undefined ? undefined : noteDisplayTitle(target.title);
    };
    let persisted = false;
    try {
      const handle = await openNotes.acquire(accountId, targetSpaceId, task.noteId);
      let changed = false;
      if (handle !== undefined) {
        try {
          changed = handle.doc.setTaskChecked(task.index, nextChecked, { expectedText: task.text, titleOf });
        } finally {
          handle.release();
        }
        if (changed) {
          await openNotes.flushAll();
          persisted = true;
        }
      }
      if (!unmounted && targetSpaceId === space.id) {
        const refreshSeq = ++tasksLoadSeq;
        const refreshed = await bridge.workspace.listTasks(targetSpaceId);
        if (!unmounted && refreshSeq === tasksLoadSeq && targetSpaceId === space.id) spaceTasks = refreshed;
      }
    } catch (error: unknown) {
      if (!unmounted && targetSpaceId === space.id) {
        if (!persisted) {
          spaceTasks = spaceTasks.map((item) => (taskKey(item) === key ? { ...item, checked: task.checked } : item));
        }
        onerror(error);
      }
    } finally {
      togglingKeys.delete(key);
    }
  }

  function folderPath(noteParentId: string | null): string | undefined {
    if (noteParentId === null || noteParentId === parentId) return undefined;
    const chain = ancestorsOf(folders, noteParentId);
    const relative = parentId === null ? chain : chain.slice(chain.indexOf(parentId) + 1);
    const names = relative.map((id) => folderById.get(id)?.name).filter((name): name is string => name !== undefined);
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
      {#if canEdit}
        <button type="button" class="action primary-action" onclick={() => oncreatenote(parentId)}>
          <Icon name="compose" />
          <span>New page</span>
        </button>
        {#if folder !== undefined}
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
        {/if}
        {#if readme === undefined}
          <button type="button" class="action" onclick={() => oncreatenote(parentId, "README")}>
            <Icon name="plus" />
            <span>Add README</span>
          </button>
        {/if}
      {/if}
      {#if folder === undefined && space.role === "owner"}
        <button type="button" class="action" onclick={oneditspace}>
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
        aria-label="New subfolder name"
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
      {#if canEdit}
        <button type="button" class="action primary-action" onclick={() => oncreatenote(parentId)}>
          <Icon name="compose" />
          <span>Create your first page</span>
        </button>
      {/if}
    </div>
  {:else}
    {#if readme !== undefined}
      <section class="readme-box" aria-label={readme.title.trim()}>
        <div class="readme-header">
          <span class="readme-label">
            <Icon name="note" icon={readme.icon} />
            <span>{readme.title.trim()}</span>
          </span>
          <button
            type="button"
            class="readme-open"
            onclick={(event) => openFromClick(event, readme.id)}
            onauxclick={(event) => openFromClick(event, readme.id)}
          >
            {canEdit ? "Edit" : "Open"}
          </button>
        </div>
        <div
          class="readme-body"
          class:clamped={readmeOverflows && !readmeExpanded}
          bind:this={readmeBodyEl}
          onfocusin={(event) => {
            if (!readmeOverflows || readmeExpanded || readmeBodyEl === undefined) return;
            if (!(event.target instanceof Element)) return;
            if (event.target.getBoundingClientRect().bottom > readmeBodyEl.getBoundingClientRect().bottom) {
              readmeExpanded = true;
            }
          }}
        >
          {#key `${accountId}:${space.id}:${readme.id}`}
            <NoteEditor
              layout="embed"
              notes={openNotes}
              {bridge}
              {accountId}
              spaceId={space.id}
              noteId={readme.id}
              spaceNotes={notes}
              spaceFolders={folders}
              canEdit={false}
              {onerror}
              {onopen}
            />
          {/key}
        </div>
        {#if readmeOverflows}
          <button type="button" class="readme-toggle" onclick={() => (readmeExpanded = !readmeExpanded)}>
            {readmeExpanded ? "Show less" : "Show more"}
          </button>
        {/if}
      </section>
    {/if}

    {#if scopedTasks.length > 0}
      <section class="block" aria-labelledby="overview-tasks-heading">
        <div class="section-head">
          <div class="section-title">
            <h2 id="overview-tasks-heading">Tasks</h2>
            <span class="section-count">{openTasks.length} open</span>
          </div>
          {#if doneTasks.length > 0}
            <button type="button" class="section-toggle" onclick={() => (showCompleted = !showCompleted)}>
              {showCompleted ? "Hide completed" : `Show ${doneTasks.length} completed`}
            </button>
          {/if}
        </div>
        {#if visibleTasks.length === 0}
          <p class="tasks-done">All tasks completed.</p>
        {:else}
          <ul class="task-list">
            {#each visibleTasks as task (`${task.noteId}:${task.index}`)}
              {@const source = noteById.get(task.noteId)}
              {@const key = taskKey(task)}
              {@const label = task.text || "Untitled task"}
              <li class="task-row" class:checked={task.checked}>
                <input
                  type="checkbox"
                  class="task-check"
                  checked={task.checked}
                  disabled={!canEdit || togglingKeys.has(key)}
                  aria-label={label}
                  onchange={() => void toggleTask(task)}
                />
                <button
                  type="button"
                  class="task-link"
                  onclick={(event) => openFromClick(event, task.noteId)}
                  onauxclick={(event) => openFromClick(event, task.noteId)}
                >
                  <span class="task-text">{label}</span>
                  {#if source !== undefined}
                    <span class="task-source">{noteDisplayTitle(source.title)}</span>
                  {/if}
                </button>
              </li>
            {/each}
          </ul>
          {#if hiddenOpenCount > 0 || (showAllOpen && openTasks.length > OPEN_TASK_LIMIT)}
            <button type="button" class="list-more" onclick={() => (showAllOpen = !showAllOpen)}>
              {showAllOpen ? "Show fewer open tasks" : `Show all ${openTasks.length} open tasks`}
            </button>
          {/if}
        {/if}
      </section>
    {/if}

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
    font-size: 21px;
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
    font-size: 12px;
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
    font-size: 12px;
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
    font-size: 12.5px;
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

  .readme-box {
    overflow: hidden;
    background: var(--bg-2);
    border-radius: 8px;
  }

  .readme-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 8px 5px 12px;
    background: color-mix(in srgb, var(--tx) 4%, var(--bg-2));
    user-select: none;
  }

  .readme-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-family: var(--mono);
    font-size: 11.5px;
    font-weight: 500;
    color: var(--tx-3);
  }

  .readme-label :global(svg) {
    width: 13px;
    height: 13px;
    flex: none;
  }

  .readme-open {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 7px;
    font-size: 11px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border-radius: 5px;
  }

  .readme-open:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .readme-body {
    padding: 12px 14px;
  }

  .readme-body.clamped {
    max-height: 320px;
    overflow: clip;
    mask-image: linear-gradient(to bottom, #000 72%, transparent);
  }

  .readme-toggle {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 28px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--tx-3);
    background: color-mix(in srgb, var(--tx) 3%, var(--bg-2));
    border-radius: 0;
  }

  .readme-toggle:hover {
    color: var(--tx);
    background: color-mix(in srgb, var(--tx) 6%, var(--bg-2));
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
    font-size: 13px;
    color: var(--tx);
    background: transparent;
    border: none;
    outline: none;
  }

  .list-more {
    align-self: flex-start;
    padding: 4px 8px;
    font-size: 12px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border-radius: 6px;
  }

  .list-more:hover {
    color: var(--tx);
    background: var(--bg-2);
  }

  .block {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .section-title {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }

  .section-count {
    font-size: 11.5px;
    color: var(--tx-4);
  }

  .section-toggle {
    padding: 2px 7px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border-radius: 5px;
  }

  .section-toggle:hover {
    color: var(--tx);
    background: var(--bg-2);
  }

  h2 {
    margin: 0;
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--tx-4);
  }

  .tasks-done {
    margin: 0;
    padding: 7px 10px;
    font-size: 12.5px;
    color: var(--tx-4);
    background: var(--bg-2);
    border-radius: 7px;
  }

  .task-list {
    display: flex;
    flex-direction: column;
    gap: 1px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .task-row {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 5px 8px;
    border-radius: 7px;
  }

  .task-row:hover {
    background: var(--bg-2);
  }

  .task-check {
    flex: none;
    width: 14px;
    height: 14px;
    margin: 0;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .task-check:disabled {
    cursor: default;
  }

  .task-link {
    display: flex;
    flex: 1;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
    padding: 0;
    font-size: 13px;
    color: var(--tx);
    text-align: left;
    background: none;
  }

  .task-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .task-row.checked .task-text {
    color: var(--tx-4);
    text-decoration: line-through;
  }

  .task-source {
    flex: none;
    max-width: 40%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11.5px;
    color: var(--tx-4);
  }

  .task-row:hover .task-source {
    color: var(--tx-3);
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
    font-size: 13px;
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
    font-size: 11.5px;
    color: var(--tx-4);
  }

  .page-time {
    flex: none;
    font-size: 11.5px;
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
    font-size: 12.5px;
    font-weight: 500;
    color: var(--tx);
  }

  .folder-count {
    flex: none;
    font-size: 11px;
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

<!-- Home overview pseudo-page: cards of all Spaces across signed-in Accounts and recent Pages filterable by last editor. -->
<script lang="ts">
  import { onDestroy } from "svelte";
  import type { AccountCatalog, Bridge, RecentPage, SpaceRole } from "../../bridge";
  import type { OpenNotes } from "../open-notes";
  import { openModeForEvent, type OpenMode } from "../tabs";
  import { noteDisplayTitle } from "../tree";
  import Icon from "./Icon.svelte";
  import SpaceTile from "./SpaceTile.svelte";

  type EditorFilter = "all" | "you" | "other";

  let {
    catalog,
    openNotes,
    bridge,
    refreshVersion,
    onopenspace,
    onopenpage,
    onerror,
  }: {
    catalog: readonly AccountCatalog[];
    openNotes: OpenNotes;
    bridge: Pick<Bridge, "workspace">;
    refreshVersion: number;
    onopenspace: (accountId: string, spaceId: string) => void;
    onopenpage: (accountId: string, spaceId: string, noteId: string, mode: OpenMode) => void;
    onerror: (error: unknown) => void;
  } = $props();

  const roleLabels: Record<SpaceRole, string> = { owner: "Owner", editor: "Editor", reader: "Reader" };

  let now = $state(Date.now());
  let filter = $state<EditorFilter>("all");
  let recent = $state.raw<readonly RecentPage[]>([]);
  let loaded = $state(false);
  let loadSeq = 0;
  let unmounted = false;

  onDestroy(() => {
    unmounted = true;
    loadSeq++;
  });

  $effect(() => {
    const timer = window.setInterval(() => {
      now = Date.now();
    }, 30_000);
    return () => window.clearInterval(timer);
  });

  $effect(() => {
    void refreshVersion;
    void catalog;
    const seq = ++loadSeq;
    void openNotes
      .flushAll()
      .catch(() => undefined)
      .then(() => bridge.workspace.recentPages(40))
      .then((pages) => {
        if (!unmounted && seq === loadSeq) {
          recent = pages;
          loaded = true;
        }
      })
      .catch((error: unknown) => {
        if (!unmounted && seq === loadSeq) onerror(error);
      });
    return () => {
      loadSeq++;
    };
  });

  const allSpaces = $derived(
    catalog.flatMap((entry) =>
      entry.spaces.map((space) => ({
        accountId: entry.accountId,
        account: entry.account,
        space,
      })),
    ),
  );

  const totalPages = $derived(allSpaces.reduce((sum, item) => sum + item.space.noteCount, 0));

  const filteredRecent = $derived(
    filter === "all"
      ? recent
      : filter === "you"
        ? recent.filter((page) => page.editedBy === "you")
        : recent.filter((page) => page.editedBy === "other"),
  );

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

  function openRecentFromClick(event: MouseEvent, item: RecentPage): void {
    if (event.button !== 0 && event.button !== 1) return;
    if (event.button === 1) event.preventDefault();
    onopenpage(item.accountId, item.spaceId, item.noteId, openModeForEvent(event));
  }
</script>

<article class="overview" aria-label="Home">
  <header class="hero">
    <div class="identity">
      <span class="home-badge" aria-hidden="true">
        <Icon name="home" />
      </span>
      <div class="titles">
        <h1>Home</h1>
        <p class="meta">
          <span>{allSpaces.length} {allSpaces.length === 1 ? "space" : "spaces"}</span>
          <span aria-hidden="true">·</span>
          <span>{totalPages} {totalPages === 1 ? "page" : "pages"}</span>
        </p>
      </div>
    </div>
  </header>

  <section class="block" aria-labelledby="home-spaces-heading">
    <h2 id="home-spaces-heading">Spaces</h2>
    {#if allSpaces.length === 0}
      <p class="empty-msg">No spaces yet.</p>
    {:else}
      <ul class="space-grid">
        {#each allSpaces as item (`${item.accountId}:${item.space.id}`)}
          <li>
            <button type="button" class="space-card" onclick={() => onopenspace(item.accountId, item.space.id)}>
              <SpaceTile name={item.space.name} color={item.space.color} icon={item.space.icon} size={32} />
              <span class="space-info">
                <span class="space-name">{item.space.name}</span>
                <span class="space-meta">
                  {item.space.noteCount}
                  {item.space.noteCount === 1 ? "page" : "pages"} · {catalog.length > 1
                    ? item.account.serverName
                    : roleLabels[item.space.role]}
                </span>
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <section class="block" aria-labelledby="home-recent-heading">
    <div class="section-head">
      <h2 id="home-recent-heading">Recent pages</h2>
      <div class="filter-group" role="tablist" aria-label="Filter recent pages by editor">
        <button
          type="button"
          role="tab"
          class="filter-btn"
          class:active={filter === "all"}
          aria-selected={filter === "all"}
          onclick={() => (filter = "all")}
        >
          All
        </button>
        <button
          type="button"
          role="tab"
          class="filter-btn"
          class:active={filter === "you"}
          aria-selected={filter === "you"}
          onclick={() => (filter = "you")}
        >
          Edited by me
        </button>
        <button
          type="button"
          role="tab"
          class="filter-btn"
          class:active={filter === "other"}
          aria-selected={filter === "other"}
          onclick={() => (filter = "other")}
        >
          Edited by others
        </button>
      </div>
    </div>

    {#if loaded && filteredRecent.length === 0}
      <p class="empty-msg">
        {#if filter === "you"}
          No pages edited by you yet.
        {:else if filter === "other"}
          No pages edited by others yet.
        {:else}
          No recent pages yet.
        {/if}
      </p>
    {:else}
      <ul class="page-list">
        {#each filteredRecent as item (`${item.spaceId}:${item.noteId}`)}
          <li>
            <button
              type="button"
              class="page-row"
              onclick={(event) => openRecentFromClick(event, item)}
              onauxclick={(event) => openRecentFromClick(event, item)}
            >
              <span class="page-icon"><Icon name="note" icon={item.icon} /></span>
              <span class="page-main">
                <span class="page-title">{noteDisplayTitle(item.title)}</span>
                <span class="page-space">
                  <SpaceTile name={item.spaceName} color={item.spaceColor} icon={item.spaceIcon} size={14} />
                  <span>{item.spaceName}</span>
                </span>
              </span>
              <span class="page-right">
                {#if item.editedBy === "you"}
                  <span class="page-editor">You</span>
                {:else if item.editedBy === "other"}
                  <span class="page-editor">{item.editorName ?? "Someone else"}</span>
                {/if}
                <span class="page-time">{formatEdited(item.updatedAt, now)}</span>
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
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

  .home-badge {
    display: grid;
    flex: none;
    place-items: center;
    width: 34px;
    height: 34px;
    color: var(--tx-2);
    background: var(--bg-2);
    border-radius: 8px;
  }

  .home-badge :global(svg) {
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

  .block {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  h2 {
    margin: 0;
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--tx-4);
  }

  .space-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(200px, 100%), 1fr));
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .space-card {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-width: 0;
    padding: 10px 12px;
    text-align: left;
    background: var(--bg-2);
    border-radius: 8px;
  }

  .space-card:hover {
    background: var(--bg-3);
  }

  .space-info {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .space-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13px;
    font-weight: 600;
    color: var(--tx);
  }

  .space-meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11.5px;
    color: var(--tx-4);
  }

  .filter-group {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    background: var(--bg-2);
    border-radius: 6px;
  }

  .filter-btn {
    padding: 3px 8px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border-radius: 5px;
  }

  .filter-btn:hover:not(.active) {
    color: var(--tx-2);
  }

  .filter-btn.active {
    color: var(--tx);
    background: var(--bg-4);
  }

  .empty-msg {
    margin: 0;
    padding: 12px 10px;
    font-size: 12.5px;
    color: var(--tx-4);
    background: var(--bg-2);
    border-radius: 8px;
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
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .page-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
  }

  .page-space {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 4px;
    font-size: 11.5px;
    color: var(--tx-4);
  }

  .page-right {
    display: inline-flex;
    flex: none;
    align-items: baseline;
    gap: 8px;
  }

  .page-editor {
    font-size: 11.5px;
    color: var(--tx-3);
  }

  .page-time {
    font-size: 11.5px;
    color: var(--tx-4);
  }
</style>

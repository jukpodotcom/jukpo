<!-- Cross-Space recent Pages list with last-editor filter tabs, shared by Desktop HomeOverview and MobileSpaces. -->
<script lang="ts">
  import { onDestroy } from "svelte";
  import type { AccountCatalog, Bridge, RecentPage, RecentPageFilter } from "../../bridge";
  import { formatEdited } from "../format";
  import type { OpenNotes } from "../open-notes";
  import { openModeForEvent, type OpenMode } from "../tabs";
  import { noteDisplayTitle } from "../tree";
  import ActionSheet from "./ActionSheet.svelte";
  import Icon from "./Icon.svelte";
  import SpaceTile from "./SpaceTile.svelte";

  let {
    catalog,
    openNotes,
    bridge,
    refreshVersion,
    layout = "desktop",
    onopenpage,
    onerror,
  }: {
    catalog: readonly AccountCatalog[];
    openNotes: OpenNotes;
    bridge: Pick<Bridge, "workspace">;
    refreshVersion: number;
    layout?: "desktop" | "mobile";
    onopenpage: (accountId: string, spaceId: string, noteId: string, mode: OpenMode) => void;
    onerror: (error: unknown) => void;
  } = $props();

  const filterOptions: readonly { value: RecentPageFilter; label: string }[] = [
    { value: "all", label: "All" },
    { value: "you", label: "Edited by me" },
    { value: "other", label: "Edited by others" },
  ];

  let now = $state(Date.now());
  let filter = $state<RecentPageFilter>("all");
  let showFilterSheet = $state(false);
  let recent = $state.raw<readonly RecentPage[]>([]);
  let loadedFilter = $state<RecentPageFilter | undefined>(undefined);
  let loadSeq = 0;
  let unmounted = false;

  const filterLabel = $derived(filterOptions.find((option) => option.value === filter)?.label ?? "All");
  const loaded = $derived(loadedFilter === filter);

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
    const activeFilter = filter;
    if (loadedFilter !== activeFilter) {
      recent = [];
    }
    const seq = ++loadSeq;
    void openNotes
      .flushAll()
      .catch(() => undefined)
      .then(() => bridge.workspace.recentPages(40, activeFilter))
      .then((pages) => {
        if (!unmounted && seq === loadSeq) {
          recent = pages;
          loadedFilter = activeFilter;
        }
      })
      .catch((error: unknown) => {
        if (!unmounted && seq === loadSeq) onerror(error);
      });
    return () => {
      loadSeq++;
    };
  });

  function openRecentFromClick(event: MouseEvent, item: RecentPage): void {
    if (loadedFilter !== filter) return;
    if (event.button !== 0 && event.button !== 1) return;
    if (event.button === 1) event.preventDefault();
    const mode = layout === "mobile" ? "current" : openModeForEvent(event);
    onopenpage(item.accountId, item.spaceId, item.noteId, mode);
  }
</script>

<section class="block" class:mobile={layout === "mobile"} aria-labelledby="home-recent-heading" aria-busy={!loaded}>
  <div class="section-head">
    <h2 id="home-recent-heading">Recent Pages</h2>
    {#if layout === "mobile"}
      <button
        type="button"
        class="filter-trigger"
        aria-label="Filter recent pages"
        aria-haspopup="menu"
        aria-expanded={showFilterSheet}
        onclick={() => (showFilterSheet = true)}
      >
        <span>{filterLabel}</span>
        <span class="trigger-chevron" aria-hidden="true"><Icon name="chevron" /></span>
      </button>
    {:else}
      <div class="filter-group" role="tablist" aria-label="Filter recent pages by editor">
        {#each filterOptions as option (option.value)}
          <button
            type="button"
            role="tab"
            class="filter-btn"
            class:active={filter === option.value}
            aria-selected={filter === option.value}
            onclick={() => (filter = option.value)}
          >
            {option.label}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  {#if loaded && recent.length === 0}
    <p class="empty-msg">
      {#if filter === "you"}
        No pages edited by you yet.
      {:else if filter === "other"}
        No pages edited by others yet.
      {:else}
        No recent pages yet.
      {/if}
    </p>
  {:else if recent.length > 0}
    <ul class="page-list">
      {#each recent as item (`${item.spaceId}:${item.noteId}`)}
        <li>
          <button
            type="button"
            class="page-row"
            onclick={(event) => openRecentFromClick(event, item)}
            onauxclick={(event) => {
              if (layout === "desktop") openRecentFromClick(event, item);
            }}
          >
            {#if layout === "mobile"}
              <span class="page-icon"><Icon name="note" icon={item.icon} /></span>
            {/if}
            <span class="page-body">
              <span class="page-line">
                <span class="page-heading">
                  {#if layout === "desktop"}
                    <span class="page-icon-inline"><Icon name="note" icon={item.icon} /></span>
                  {/if}
                  <span class="page-title">{noteDisplayTitle(item.title)}</span>
                </span>
                {#if item.editedBy === "you"}
                  <span class="page-editor">You</span>
                {:else if item.editedBy === "other"}
                  <span class="page-editor">{item.editorName ?? "Someone else"}</span>
                {/if}
              </span>
              <span class="page-line">
                <span class="page-space">
                  <SpaceTile name={item.spaceName} color={item.spaceColor} icon={item.spaceIcon} size={14} />
                  <span>{item.spaceName}</span>
                </span>
                <span class="page-time">{formatEdited(item.updatedAt, now)}</span>
              </span>
            </span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

{#if showFilterSheet}
  <ActionSheet
    label="Filter recent pages"
    actions={filterOptions.map((option) => ({
      label: option.label,
      checked: filter === option.value,
      run: () => (filter = option.value),
    }))}
    onclose={() => (showFilterSheet = false)}
  />
{/if}

<style>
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

  .filter-group {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    background: var(--bg-2);
    border-radius: 7px;
  }

  .filter-btn {
    padding: 3px 8px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--tx-3);
    background: none;
    border-radius: 5px;
  }

  .filter-btn:hover {
    color: var(--tx);
  }

  .filter-btn.active {
    color: var(--tx);
    background: var(--bg-4);
  }

  .empty-msg {
    margin: 0;
    padding: 12px 0;
    font-size: 12.5px;
    color: var(--tx-4);
  }

  .page-list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .page-row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: calc(100% + 16px);
    margin: 0 -8px;
    padding: 7px 8px;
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
    width: 32px;
    height: 32px;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 8px;
  }

  .page-icon :global(svg) {
    width: 18px;
    height: 18px;
  }

  .page-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .page-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-width: 0;
  }

  .page-heading {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .page-icon-inline {
    display: grid;
    flex: none;
    place-items: center;
    width: 14px;
    height: 14px;
    color: var(--tx-3);
  }

  .page-icon-inline :global(svg) {
    width: 14px;
    height: 14px;
  }

  .page-row:hover .page-icon-inline {
    color: var(--accent-text);
  }

  .page-title {
    overflow: hidden;
    font-size: 13px;
    font-weight: 500;
    line-height: 1.3;
    color: var(--tx);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .page-space {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: 11.5px;
    line-height: 1.3;
    color: var(--tx-4);
  }

  .page-space span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .page-editor {
    flex: none;
    max-width: 120px;
    overflow: hidden;
    font-size: 11.5px;
    line-height: 1.3;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .page-time {
    flex: none;
    font-size: 11.5px;
    line-height: 1.3;
    color: var(--tx-4);
    white-space: nowrap;
  }

  .block.mobile {
    margin-top: 24px;
    gap: 8px;
  }

  .block.mobile .section-head {
    flex-wrap: nowrap;
    padding: 0 4px;
  }

  .block.mobile h2 {
    font-size: 13px;
  }

  .filter-trigger {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 4px;
    min-height: 44px;
    margin: -10px -8px -10px 0;
    padding: 0 10px;
    font-size: 13.5px;
    font-weight: 500;
    color: var(--accent-text);
    background: transparent;
    border-radius: 8px;
    -webkit-tap-highlight-color: transparent;
  }

  .filter-trigger:active {
    background: var(--bg-2);
  }

  .trigger-chevron {
    display: grid;
    transform: rotate(90deg);
  }

  .trigger-chevron :global(svg) {
    width: 14px;
    height: 14px;
  }

  .block.mobile .page-list {
    overflow: hidden;
    background: var(--bg-2);
    border-radius: 12px;
  }

  .block.mobile .page-list li + li {
    border-top: 1px solid var(--bg-3);
  }

  .block.mobile .page-row {
    width: 100%;
    min-height: 56px;
    margin: 0;
    padding: 10px 14px;
    gap: 12px;
    border-radius: 0;
    -webkit-tap-highlight-color: transparent;
  }

  .block.mobile .page-row:hover {
    background: transparent;
  }

  .block.mobile .page-row:active {
    background: var(--bg-3);
  }

  .block.mobile .page-body {
    gap: 2px;
  }

  .block.mobile .page-title {
    font-size: 15px;
  }

  .block.mobile .page-space {
    gap: 4px;
    font-size: 12.5px;
  }

  .block.mobile .page-editor,
  .block.mobile .page-time {
    font-size: 12px;
  }

  .block.mobile .empty-msg {
    padding: 14px 4px;
    font-size: 14px;
  }
</style>

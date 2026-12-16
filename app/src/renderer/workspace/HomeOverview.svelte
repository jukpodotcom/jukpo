<!-- Home overview pseudo-page: cards of all Spaces in signed-in Accounts; recent Pages filterable by last editor. -->
<script lang="ts">
  import type { AccountCatalog, Bridge } from "../../bridge";
  import { roleLabels } from "../format";
  import type { OpenNotes } from "../open-notes";
  import { spaceBadgeFor, spaceBadgeLabels } from "../space-access";
  import type { OpenMode } from "../tabs";
  import Icon from "./Icon.svelte";
  import RecentPagesSection from "./RecentPagesSection.svelte";
  import SpaceTile from "./SpaceTile.svelte";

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
    bridge: Pick<Bridge, "index">;
    refreshVersion: number;
    onopenspace: (accountId: string, spaceId: string) => void;
    onopenpage: (accountId: string, spaceId: string, noteId: string, mode: OpenMode) => void;
    onerror: (error: unknown) => void;
  } = $props();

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
          {@const badge = spaceBadgeFor(item.space)}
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
              {#if badge === "locked"}
                <span class="state-chip"><Icon name="lock" /> {spaceBadgeLabels[badge]}</span>
              {:else if badge === "unsaved"}
                <span class="state-chip attention"><Icon name="warning" /> {spaceBadgeLabels[badge]}</span>
              {:else if badge === "read-only"}
                <span class="state-chip">{spaceBadgeLabels[badge]}</span>
              {/if}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <RecentPagesSection {catalog} {openNotes} {bridge} {refreshVersion} {onopenpage} {onerror} />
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

  .state-chip {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    font-size: 11px;
    font-weight: 500;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 5px;
  }

  .state-chip :global(svg) {
    width: 12px;
    height: 12px;
  }

  .state-chip.attention {
    color: var(--clay-text);
    background: var(--clay-tint);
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

  .empty-msg {
    margin: 0;
    padding: 12px 10px;
    font-size: 12.5px;
    color: var(--tx-4);
    background: var(--bg-2);
    border-radius: 8px;
  }
</style>

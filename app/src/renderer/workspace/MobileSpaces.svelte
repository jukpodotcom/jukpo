<!-- Mobile root pane listing every Space grouped by Account, with counts, New space, and Accounts access. -->
<script lang="ts">
  import type { AccountCatalog, SpaceSummary } from "../../bridge";
  import { contentsSummary } from "../tree";
  import Icon from "./Icon.svelte";
  import MobileBar from "./MobileBar.svelte";
  import SpaceTile from "./SpaceTile.svelte";

  let {
    catalog,
    loading,
    onenter,
    oncreatespace,
    onspaceoptions,
    onaccounts,
  }: {
    catalog: readonly AccountCatalog[];
    loading: boolean;
    onenter: (accountId: string, spaceId: string) => void;
    oncreatespace: (entry: AccountCatalog) => void;
    onspaceoptions: (accountId: string, space: SpaceSummary) => void;
    onaccounts: () => void;
  } = $props();
</script>

<MobileBar>
  <button type="button" aria-label="Accounts" title="Accounts" onclick={onaccounts}>
    <Icon name="person" />
  </button>
</MobileBar>

<div class="scroll">
  <h1>Spaces</h1>

  {#if catalog.length === 0}
    <p class="quiet-note" role="status" aria-live="polite">{loading ? "Loading your spaces…" : "No spaces yet."}</p>
  {/if}

  {#each catalog as entry (entry.accountId)}
    <section class="group" aria-label="{entry.account.displayName} on {entry.account.serverName}">
      <div class="group-head">
        <div class="who">
          <span class="who-name">{entry.account.displayName}</span>
          <span class="who-server">{entry.account.serverName}</span>
        </div>
        <button type="button" class="new-space" onclick={() => oncreatespace(entry)}>
          <Icon name="plus" />
          <span>New space</span>
        </button>
      </div>

      {#if entry.spaces.length === 0}
        <p class="quiet-note">No spaces on {entry.account.serverName} yet.</p>
      {:else}
        <ul class="list">
          {#each entry.spaces as space (space.id)}
            <li class="row">
              <button type="button" class="open" onclick={() => onenter(entry.accountId, space.id)}>
                <SpaceTile name={space.name} color={space.color} icon={space.icon} size={40} />
                <span class="text">
                  <span class="name">{space.name}</span>
                  <span class="meta">{contentsSummary(space.noteCount, space.folderCount)}</span>
                </span>
                <span class="chevron"><Icon name="chevron" /></span>
              </button>
              {#if space.role === "owner"}
                <button
                  type="button"
                  class="options"
                  aria-label="Options for {space.name}"
                  onclick={() => onspaceoptions(entry.accountId, space)}
                >
                  <Icon name="more" />
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/each}
</div>

<style>
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 max(16px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
  }

  h1 {
    margin: 0 0 18px;
    padding: 0 4px;
    font-size: 30px;
  }

  .group + .group {
    margin-top: 24px;
  }

  .group-head {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 8px;
    padding: 0 4px;
  }

  .who {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    line-height: 1.3;
  }

  .who-name,
  .who-server {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .who-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--tx-2);
  }

  .who-server {
    font-size: 12px;
    color: var(--tx-4);
  }

  .new-space {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 12px;
    font-size: 14px;
    font-weight: 600;
    color: var(--accent-text);
    background: transparent;
  }

  .new-space:active {
    background: var(--bg-2);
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
    min-height: 64px;
    padding: 10px 8px 10px 12px;
    text-align: left;
    background: transparent;
    border-radius: 0;
  }

  .open:active,
  .options:active {
    background: var(--bg-3);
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
    font-weight: 600;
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

  .quiet-note {
    margin: 0;
    padding: 8px 4px;
    font-size: 14px;
    color: var(--tx-3);
  }
</style>

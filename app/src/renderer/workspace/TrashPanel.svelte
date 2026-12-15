<!-- Modal dialog for a Space's Trash, supporting restore, permanent erase, and empty trash. -->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { TrashItem, TreeItem } from "../../bridge";
  import { formatEdited } from "../format";
  import { scheduleFocusReturn } from "../focus-return";
  import { noteDisplayTitle } from "../tree";
  import Icon from "./Icon.svelte";

  let {
    spaceName,
    items,
    canEdit,
    onrestore,
    onerase,
    onempty,
    onclose,
  }: {
    spaceName: string;
    items: readonly TrashItem[];
    canEdit: boolean;
    onrestore: (item: TreeItem) => Promise<boolean>;
    onerase: (item: TreeItem) => Promise<boolean>;
    onempty: () => Promise<boolean>;
    onclose: () => void;
  } = $props();

  const previous = document.activeElement;
  const now = Date.now();
  let dialogEl = $state<HTMLDivElement | undefined>(undefined);
  let busy = $state(false);
  let confirmItemId = $state<string | undefined>(undefined);
  let confirmEmpty = $state(false);
  let errorMessage = $state<string | undefined>(undefined);

  onMount(() => {
    dialogEl?.focus();
  });

  function close(): void {
    onclose();
    void tick().then(() => scheduleFocusReturn(previous));
  }

  function itemLabel(entry: TrashItem): string {
    return entry.item.kind === "note" ? noteDisplayTitle(entry.label) : entry.label;
  }

  async function runRestore(item: TreeItem): Promise<void> {
    if (busy) return;
    busy = true;
    errorMessage = undefined;
    confirmItemId = undefined;
    confirmEmpty = false;
    try {
      await onrestore(item);
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function runErase(item: TreeItem): Promise<void> {
    if (busy) return;
    busy = true;
    errorMessage = undefined;
    try {
      const ok = await onerase(item);
      if (ok) confirmItemId = undefined;
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function runEmpty(): Promise<void> {
    if (busy) return;
    busy = true;
    errorMessage = undefined;
    try {
      const ok = await onempty();
      if (ok) confirmEmpty = false;
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (confirmItemId !== undefined || confirmEmpty) {
        confirmItemId = undefined;
        confirmEmpty = false;
      } else {
        close();
      }
    }
  }}
/>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class="backdrop"
  onclick={(event) => {
    if (event.target === event.currentTarget) close();
  }}
>
  <div bind:this={dialogEl} class="dialog" role="dialog" aria-modal="true" aria-label="Trash" tabindex="-1">
    <header>
      <div class="title-group">
        <h2>Trash</h2>
        <span class="space-tag">{spaceName}</span>
      </div>
      <div class="header-actions">
        {#if canEdit && items.length > 0}
          {#if confirmEmpty}
            <button type="button" class="danger-solid" disabled={busy} onclick={() => void runEmpty()}>
              Confirm empty
            </button>
            <button type="button" class="ghost" disabled={busy} onclick={() => (confirmEmpty = false)}> Cancel </button>
          {:else}
            <button
              type="button"
              class="danger-ghost"
              disabled={busy}
              onclick={() => {
                confirmItemId = undefined;
                confirmEmpty = true;
              }}
            >
              Empty trash
            </button>
          {/if}
        {/if}
        <button type="button" class="icon-close" aria-label="Close trash" onclick={close}>
          <Icon name="close" />
        </button>
      </div>
    </header>

    {#if errorMessage !== undefined}
      <p class="error" role="alert">{errorMessage}</p>
    {/if}

    {#if items.length === 0}
      <div class="empty">
        <Icon name="trash" />
        <p class="empty-title">Trash is empty.</p>
        <p class="empty-sub">Deleted pages and folders appear here until you permanently erase them.</p>
      </div>
    {:else}
      <ul class="list" aria-label="Trashed items">
        {#each items as entry (`${entry.item.kind}:${entry.item.id}`)}
          {@const label = itemLabel(entry)}
          {@const confirming = confirmItemId === entry.item.id}
          <li class="row">
            <div class="info">
              <span class="item-icon" aria-hidden="true">
                <Icon name={entry.item.kind} icon={entry.icon} />
              </span>
              <div class="text">
                <span class="name">{label}</span>
                <span class="meta">
                  Deleted {formatEdited(entry.deletedAt, now).toLowerCase()}
                  {#if entry.item.kind === "folder" && entry.noteCount > 0}
                    · {entry.noteCount} {entry.noteCount === 1 ? "page" : "pages"}
                  {/if}
                </span>
              </div>
            </div>
            {#if canEdit}
              <div class="actions">
                {#if confirming}
                  <button type="button" class="danger-solid" disabled={busy} onclick={() => void runErase(entry.item)}>
                    Erase forever
                  </button>
                  <button type="button" class="ghost" disabled={busy} onclick={() => (confirmItemId = undefined)}>
                    Cancel
                  </button>
                {:else}
                  <button type="button" class="ghost" disabled={busy} onclick={() => void runRestore(entry.item)}>
                    Restore
                  </button>
                  <button
                    type="button"
                    class="danger-ghost"
                    disabled={busy}
                    onclick={() => {
                      confirmEmpty = false;
                      confirmItemId = entry.item.id;
                    }}
                  >
                    Erase
                  </button>
                {/if}
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 45;
    display: grid;
    place-items: center;
    padding: 24px;
    background: var(--backdrop);
  }

  .dialog {
    display: flex;
    flex-direction: column;
    width: min(560px, 100%);
    max-height: min(620px, 82dvh);
    overflow: hidden;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 12px;
    box-shadow: var(--dialog-shadow);
    outline: none;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 16px;
    border-bottom: 1px solid var(--bg-3);
  }

  .title-group {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }

  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: var(--tx);
  }

  .space-tag {
    font-size: 12.5px;
    color: var(--tx-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
  }

  .icon-close {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .icon-close:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .error {
    margin: 12px 16px 0;
    padding: 8px 10px;
    font-size: 13px;
    color: var(--ember-on-tint);
    background: var(--ember-tint);
    border-radius: 8px;
  }

  .empty {
    display: grid;
    place-items: center;
    gap: 6px;
    padding: 48px 24px;
    text-align: center;
    color: var(--tx-3);
  }

  .empty-title {
    margin: 4px 0 0;
    font-size: 14px;
    font-weight: 500;
    color: var(--tx-2);
  }

  .empty-sub {
    margin: 0;
    max-width: 320px;
    font-size: 12.5px;
    color: var(--tx-3);
  }

  .list {
    margin: 0;
    padding: 8px 0;
    list-style: none;
    overflow-y: auto;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 9px 16px;
  }

  .row:hover {
    background: var(--bg-2);
  }

  .info {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1;
  }

  .item-icon {
    display: grid;
    place-items: center;
    flex: none;
    color: var(--tx-3);
  }

  .text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .name {
    font-size: 13.5px;
    font-weight: 500;
    color: var(--tx);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    font-size: 12px;
    color: var(--tx-3);
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
  }

  .ghost,
  .danger-ghost,
  .danger-solid {
    padding: 5px 10px;
    font-size: 12.5px;
    font-weight: 500;
    border-radius: 6px;
  }

  .ghost {
    color: var(--tx-2);
    background: var(--bg-3);
  }

  .ghost:hover:not(:disabled) {
    color: var(--tx);
    background: var(--bg-4);
  }

  .danger-ghost {
    color: var(--ember-text);
    background: none;
  }

  .danger-ghost:hover:not(:disabled) {
    background: var(--ember-tint);
  }

  .danger-solid {
    color: var(--bg);
    background: var(--ember-text);
  }

  .danger-solid:hover:not(:disabled) {
    filter: brightness(1.06);
  }

  button:disabled {
    opacity: 0.55;
    cursor: default;
  }
</style>

<!-- Modal dialog for a Space's Trash, supporting restore, permanent erase, and empty trash. -->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { TrashItem, TreeItem } from "../../bridge";
  import { formatEdited } from "../format";
  import { scheduleFocusReturn } from "../focus-return";
  import { noteDisplayTitle } from "../tree";
  import Icon from "./Icon.svelte";

  let {
    layout,
    spaceName,
    items,
    canEdit,
    onrestore,
    onerase,
    onempty,
    onclose,
  }: {
    layout: "desktop" | "mobile";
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

  $effect(() => {
    if (items.length === 0) {
      confirmEmpty = false;
      confirmItemId = undefined;
    } else if (confirmItemId !== undefined && !items.some((entry) => entry.item.id === confirmItemId)) {
      confirmItemId = undefined;
    }
  });

  function close(): void {
    onclose();
    void tick().then(() => scheduleFocusReturn(previous));
  }

  function itemLabel(entry: TrashItem): string {
    return entry.item.kind === "note" ? noteDisplayTitle(entry.label) : entry.label;
  }

  function focusTarget(selector: string): void {
    const el = dialogEl?.querySelector<HTMLElement>(selector);
    if (el) el.focus();
    else dialogEl?.focus();
  }

  function focusRowAction(itemId: string, action: string): void {
    focusTarget(`[data-item-id="${CSS.escape(itemId)}"] [data-action="${action}"]`);
  }

  function focusAfterRowRemoval(removedIndex: number): void {
    const next = items[removedIndex] ?? items[removedIndex - 1];
    if (next) focusRowAction(next.item.id, "restore");
    else dialogEl?.focus();
  }

  function startEmpty(): void {
    confirmItemId = undefined;
    confirmEmpty = true;
    void tick().then(() => focusTarget('[data-action="empty-cancel"]'));
  }

  function cancelEmpty(): void {
    confirmEmpty = false;
    void tick().then(() => focusTarget('[data-action="empty-start"]'));
  }

  function startErase(itemId: string): void {
    confirmEmpty = false;
    confirmItemId = itemId;
    void tick().then(() => focusRowAction(itemId, "erase-cancel"));
  }

  function cancelErase(itemId: string): void {
    confirmItemId = undefined;
    void tick().then(() => focusRowAction(itemId, "erase-start"));
  }

  async function runRestore(item: TreeItem): Promise<void> {
    if (busy) return;
    const index = items.findIndex((entry) => entry.item.id === item.id);
    let restored = false;
    busy = true;
    errorMessage = undefined;
    confirmItemId = undefined;
    confirmEmpty = false;
    try {
      restored = await onrestore(item);
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
      void tick().then(() => {
        if (restored) focusAfterRowRemoval(index);
        else focusRowAction(item.id, "restore");
      });
    }
  }

  async function runErase(item: TreeItem): Promise<void> {
    if (busy) return;
    const index = items.findIndex((entry) => entry.item.id === item.id);
    let erased = false;
    busy = true;
    errorMessage = undefined;
    try {
      erased = await onerase(item);
      if (erased) confirmItemId = undefined;
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
      void tick().then(() => {
        if (erased) focusAfterRowRemoval(index);
        else focusRowAction(item.id, "erase-cancel");
      });
    }
  }

  async function runEmpty(): Promise<void> {
    if (busy) return;
    let emptied = false;
    busy = true;
    errorMessage = undefined;
    try {
      emptied = await onempty();
      if (emptied) confirmEmpty = false;
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
      void tick().then(() => {
        if (emptied) dialogEl?.focus();
        else focusTarget('[data-action="empty-cancel"]');
      });
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (confirmEmpty) {
        cancelEmpty();
      } else if (confirmItemId !== undefined) {
        cancelErase(confirmItemId);
      } else {
        close();
      }
      return;
    }
    if (event.key !== "Tab" || dialogEl === undefined) return;
    const focusables = [
      ...dialogEl.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ];
    if (focusables.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (first === undefined || last === undefined) return;
    const active = document.activeElement;
    if (!dialogEl.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && (active === first || active === dialogEl)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class="backdrop"
  class:mobile={layout === "mobile"}
  onclick={(event) => {
    if (event.target === event.currentTarget) close();
  }}
>
  <div
    bind:this={dialogEl}
    class="dialog"
    class:mobile={layout === "mobile"}
    role="dialog"
    aria-modal="true"
    aria-label="Trash"
    tabindex="-1"
  >
    <header>
      <div class="title-group">
        <h2>Trash</h2>
        {#if !(layout === "mobile" && confirmEmpty)}
          <span class="space-tag">{spaceName}</span>
        {/if}
      </div>
      <div class="header-actions">
        {#if canEdit && items.length > 0}
          {#if confirmEmpty}
            <button type="button" class="danger-solid" disabled={busy} onclick={() => void runEmpty()}>
              Confirm empty
            </button>
            <button type="button" class="ghost" data-action="empty-cancel" disabled={busy} onclick={cancelEmpty}>
              Cancel
            </button>
          {:else}
            <button type="button" class="danger-ghost" data-action="empty-start" disabled={busy} onclick={startEmpty}>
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
          <li class="row" class:confirming data-item-id={entry.item.id}>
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
                  <button
                    type="button"
                    class="ghost"
                    data-action="erase-cancel"
                    disabled={busy}
                    onclick={() => cancelErase(entry.item.id)}
                  >
                    Cancel
                  </button>
                {:else}
                  <button
                    type="button"
                    class="ghost"
                    data-action="restore"
                    disabled={busy}
                    onclick={() => void runRestore(entry.item)}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    class="danger-ghost"
                    data-action="erase-start"
                    disabled={busy}
                    onclick={() => startErase(entry.item.id)}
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
    z-index: 50;
    display: grid;
    place-items: center;
    background: var(--modal-backdrop);
    backdrop-filter: blur(6px);
  }

  .dialog {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: min(500px, 100% - 32px);
    max-height: calc(100dvh - 48px);
    padding: 14px 16px;
    overflow: hidden;
    background: var(--bg-2);
    border-radius: 10px;
    outline: none;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex: none;
  }

  .title-group {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }

  h2 {
    margin: 0;
    font-size: 1.4rem;
    font-weight: 600;
    letter-spacing: -0.015em;
    color: var(--tx);
  }

  .space-tag {
    font-size: 1.2rem;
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
    width: 24px;
    height: 24px;
    margin-right: -4px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
    border-radius: 6px;
  }

  .icon-close:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .error {
    margin: 0;
    padding: 8px 10px;
    font-size: 1.3rem;
    color: var(--ember-on-tint);
    background: var(--ember-tint);
    border-radius: 8px;
  }

  .empty {
    display: grid;
    place-items: center;
    gap: 6px;
    padding: 40px 20px;
    text-align: center;
    color: var(--tx-3);
  }

  .empty-title {
    margin: 4px 0 0;
    font-size: 1.35rem;
    font-weight: 500;
    color: var(--tx-2);
  }

  .empty-sub {
    margin: 0;
    max-width: 300px;
    font-size: 1.2rem;
    color: var(--tx-3);
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-y: auto;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 9px 12px;
    background: var(--bg-3);
    border-radius: 8px;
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
    font-size: 1.3rem;
    font-weight: 500;
    color: var(--tx);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    font-size: 1.15rem;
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
    font-size: 1.2rem;
    font-weight: 500;
    border-radius: 6px;
  }

  .ghost {
    color: var(--tx-2);
    background: var(--bg-4);
  }

  .ghost:hover:not(:disabled) {
    color: var(--tx);
    filter: brightness(1.06);
  }

  .danger-ghost {
    color: var(--ember-text);
    background: transparent;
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

  .backdrop.mobile {
    place-items: stretch;
    background: var(--bg);
    backdrop-filter: none;
  }

  .dialog.mobile {
    gap: 0;
    width: 100%;
    height: calc(100dvh - var(--keyboard-inset, 0px));
    max-height: none;
    padding: 0;
    background: var(--bg);
    border-radius: 0;
  }

  .dialog.mobile header {
    min-height: calc(52px + env(safe-area-inset-top));
    padding: calc(env(safe-area-inset-top) + 4px) max(16px, env(safe-area-inset-right)) 8px
      max(16px, env(safe-area-inset-left));
    border-bottom: 1px solid var(--bg-3);
  }

  .dialog.mobile h2 {
    font-size: 1.7rem;
  }

  .dialog.mobile .error {
    margin: 12px max(16px, env(safe-area-inset-right)) 0 max(16px, env(safe-area-inset-left));
  }

  .dialog.mobile .empty {
    margin: auto 0;
    padding: 40px max(24px, env(safe-area-inset-right)) 40px max(24px, env(safe-area-inset-left));
  }

  .dialog.mobile .list {
    flex: 1;
    gap: 8px;
    padding: 12px max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
  }

  .dialog.mobile .row {
    gap: 10px;
    padding: 10px 12px;
    background: var(--bg-2);
  }

  .dialog.mobile .row.confirming {
    flex-wrap: wrap;
  }

  .dialog.mobile .row.confirming .actions {
    flex-basis: 100%;
    justify-content: flex-end;
  }

  .dialog.mobile .name {
    font-size: 1.45rem;
  }

  .dialog.mobile .meta {
    font-size: 1.2rem;
  }

  .dialog.mobile .actions {
    gap: 6px;
  }

  .dialog.mobile .icon-close {
    width: 44px;
    height: 44px;
    margin: -8px;
  }

  .dialog.mobile .ghost,
  .dialog.mobile .danger-ghost,
  .dialog.mobile .danger-solid {
    min-height: 36px;
    padding: 0 11px;
    font-size: 1.3rem;
  }
</style>

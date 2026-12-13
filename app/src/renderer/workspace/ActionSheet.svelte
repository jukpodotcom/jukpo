<!-- Touch bottom sheet of actions for one Space, Folder, or Note, kept clear of the home indicator. -->
<script lang="ts">
  import type { MenuAction } from "./ContextMenu.svelte";
  import Icon from "./Icon.svelte";

  let {
    label,
    actions,
    onclose,
  }: {
    label: string;
    actions: readonly MenuAction[];
    onclose: () => void;
  } = $props();

  let sheetEl = $state<HTMLElement | undefined>(undefined);

  $effect(() => {
    sheetEl?.focus();
  });

  function choose(action: MenuAction): void {
    const top = sheetEl?.getBoundingClientRect().top ?? 0;
    onclose();
    action.run({ x: 0, y: top });
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
    }
  }}
/>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onclose}>
  <div
    bind:this={sheetEl}
    class="sheet"
    role="dialog"
    aria-modal="true"
    aria-label={label}
    tabindex="-1"
    onclick={(event) => event.stopPropagation()}
  >
    <p class="title">{label}</p>
    <div class="actions" role="menu" aria-label={label}>
      {#each actions as action, index (index)}
        <button
          type="button"
          role="menuitem"
          class="item"
          class:destructive={action.destructive === true}
          onclick={() => choose(action)}
        >
          <Icon name={action.icon} />
          <span>{action.label}</span>
        </button>
      {/each}
    </div>
    <button type="button" class="cancel" onclick={onclose}>Cancel</button>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: flex-end;
    background: rgb(16 14 12 / 0.45);
  }

  .sheet {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
    max-height: calc(100dvh - max(24px, env(safe-area-inset-top)));
    padding: 8px max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom))
      max(12px, env(safe-area-inset-left));
    overflow-y: auto;
    background: var(--bg-2);
    border-top: 1px solid var(--bg-4);
    border-radius: 18px 18px 0 0;
    box-shadow: var(--dialog-shadow);
  }

  .sheet:focus {
    outline: none;
  }

  .title {
    margin: 0;
    padding: 8px 12px 4px;
    overflow: hidden;
    font-size: 13px;
    font-weight: 600;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .actions {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 12px;
  }

  .item {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 52px;
    padding: 0 16px;
    font-size: 16px;
    font-weight: 500;
    color: var(--tx);
    text-align: left;
    background: transparent;
    border-radius: 0;
  }

  .item + .item {
    border-top: 1px solid var(--bg-3);
  }

  .item :global(svg) {
    width: 18px;
    height: 18px;
    color: var(--tx-3);
  }

  .item:active {
    background: var(--bg-3);
  }

  .item.destructive,
  .item.destructive :global(svg) {
    color: var(--ember-text);
  }

  .cancel {
    min-height: 52px;
    font-size: 16px;
    font-weight: 600;
    color: var(--tx);
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 12px;
  }

  .cancel:active {
    background: var(--bg-3);
  }
</style>

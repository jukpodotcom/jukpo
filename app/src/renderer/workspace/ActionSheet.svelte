<!-- Touch bottom sheet of actions or choices (Space, Folder, Page, Sort, or New), kept clear of the home indicator. -->
<script lang="ts">
  import { tick } from "svelte";
  import { rememberOpener, returnFocus, scheduleFocusReturn } from "../focus-return";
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

  const previous = document.activeElement;
  let sheetEl = $state<HTMLElement | undefined>(undefined);
  let cancelEl = $state<HTMLButtonElement | undefined>(undefined);

  $effect(() => {
    if (sheetEl === undefined) return;
    rememberOpener(sheetEl, previous);
    const preferred =
      sheetEl.querySelector<HTMLElement>('.actions button[aria-checked="true"]') ??
      sheetEl.querySelector<HTMLElement>(".actions button");
    (preferred ?? sheetEl).focus();
  });

  $effect(() => {
    void actions;
    if (sheetEl === undefined) return;
    // If a live update removes the focused action button, move focus to Cancel rather than reusing its slot.
    void tick().then(() => {
      if (sheetEl !== undefined && !sheetEl.contains(document.activeElement)) {
        (cancelEl ?? sheetEl).focus();
      }
    });
  });

  function cancel(): void {
    onclose();
    returnFocus(previous);
    void tick().then(() => scheduleFocusReturn(previous));
  }

  function choose(action: MenuAction): void {
    const top = sheetEl?.getBoundingClientRect().top ?? 0;
    onclose();
    returnFocus(previous);
    action.run({ x: 0, y: top });
  }
  function trapFocus(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
      return;
    }
    if (
      (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") &&
      sheetEl !== undefined
    ) {
      const items = [...sheetEl.querySelectorAll<HTMLElement>(".actions button:not([disabled])")];
      if (items.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Home") {
          items[0]?.focus();
        } else if (event.key === "End") {
          items[items.length - 1]?.focus();
        } else {
          const active = document.activeElement instanceof HTMLElement ? items.indexOf(document.activeElement) : -1;
          const step = event.key === "ArrowDown" ? 1 : -1;
          const from = active === -1 && step < 0 ? 0 : active;
          items[(from + step + items.length) % items.length]?.focus();
        }
      }
      return;
    }
    if (event.key !== "Tab" || sheetEl === undefined) return;
    event.stopPropagation();
    const focusables = [
      ...sheetEl.querySelectorAll<HTMLElement>(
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
    if (!sheetEl.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && (active === first || active === sheetEl)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
</script>

<svelte:window onkeydowncapture={trapFocus} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class="backdrop"
  onmousedown={(event) => {
    if (event.target === event.currentTarget) event.preventDefault();
  }}
  onclick={cancel}
>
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
      {#each actions as action, index (action.id ?? `${index}:${action.label}`)}
        <button
          type="button"
          role={action.checked !== undefined ? "menuitemradio" : "menuitem"}
          aria-checked={action.checked}
          class="item"
          class:group-start={action.dividerBefore === true && index > 0}
          class:destructive={action.destructive === true}
          onclick={() => choose(action)}
        >
          {#if action.icon !== undefined}
            <Icon name={action.icon} />
          {/if}
          <span>{action.label}</span>
          {#if action.checked}
            <span class="check" aria-hidden="true"><Icon name="check" /></span>
          {/if}
        </button>
      {/each}
    </div>
    <button bind:this={cancelEl} type="button" class="cancel" onclick={cancel}>Cancel</button>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: flex;
    align-items: flex-end;
    background: var(--modal-backdrop);
    backdrop-filter: blur(6px);
  }

  .sheet {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;
    max-height: calc(100dvh - var(--keyboard-inset, 0px) - max(24px, env(safe-area-inset-top)));
    margin-bottom: var(--keyboard-inset, 0px);
    padding: 8px max(12px, env(safe-area-inset-right))
      max(12px, calc(env(safe-area-inset-bottom) - var(--keyboard-inset, 0px))) max(12px, env(safe-area-inset-left));
    overflow: hidden;
    background: var(--bg-2);
    border-radius: 16px 16px 0 0;
  }

  .sheet:focus {
    outline: none;
  }

  .title {
    margin: 0;
    padding: 8px 12px 2px;
    overflow: hidden;
    font-size: 1.3rem;
    font-weight: 600;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .actions {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    background: var(--bg);
    border-radius: 12px;
  }

  .item {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 50px;
    padding: 0 16px;
    flex: none;
    font-size: 1.55rem;
    font-weight: 500;
    color: var(--tx);
    text-align: left;
    background: transparent;
    border-radius: 0;
  }

  .item span {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .item .check {
    display: grid;
    flex: none;
    place-items: center;
    color: var(--accent-text);
  }

  .item + .item {
    border-top: 1px solid var(--bg-3);
  }

  .item.group-start {
    border-top: 1.5px solid var(--bg-4);
  }

  .item :global(svg) {
    width: 18px;
    height: 18px;
    color: var(--tx-3);
  }

  .item .check :global(svg) {
    width: 16px;
    height: 16px;
    color: inherit;
  }

  .item:active {
    background: var(--bg-3);
  }

  .item.destructive,
  .item.destructive :global(svg) {
    color: var(--ember-text);
  }

  .cancel {
    min-height: 50px;
    font-size: 1.55rem;
    font-weight: 600;
    color: var(--tx);
    background: var(--bg);
    border-radius: 12px;
  }

  .cancel:active {
    background: var(--bg-3);
  }
</style>

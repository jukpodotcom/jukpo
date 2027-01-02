<!-- Floating accessible context menu positioned inside the viewport. -->
<script lang="ts" module>
  import type { UiIconName } from "./Icon.svelte";

  export type MenuAction = {
    id?: string;
    label: string;
    icon?: UiIconName;
    checked?: boolean;
    dividerBefore?: boolean;
    destructive?: boolean;
    run: (at: { x: number; y: number }) => void;
  };
</script>

<script lang="ts">
  import { tick } from "svelte";
  import { rememberOpener, returnFocus, scheduleFocusReturn } from "../focus-return";
  import Icon from "./Icon.svelte";

  let {
    label,
    at,
    actions,
    trigger,
    onclose,
  }: {
    label: string;
    at: { x: number; y: number; edge?: "right" };
    actions: readonly MenuAction[];
    trigger?: HTMLElement;
    onclose: () => void;
  } = $props();

  const opener = document.activeElement;
  let menuEl = $state<HTMLElement | undefined>(undefined);
  let place = $state({ left: 0, top: 0 });
  // Once closed, the caller may have dropped the props this menu reads, so events still arriving are ignored.
  let closed = false;

  function close(): void {
    closed = true;
    onclose();
  }

  $effect(() => {
    if (menuEl === undefined) return;
    const { width, height } = menuEl.getBoundingClientRect();
    const rawLeft = at.edge === "right" ? at.x - width : at.x;
    place = {
      left: Math.max(6, Math.min(rawLeft, window.innerWidth - width - 6)),
      top: Math.max(6, Math.min(at.y, window.innerHeight - height - 6)),
    };
    rememberOpener(menuEl, opener);
    menuEl.focus();
  });

  $effect(() => {
    void actions;
    if (menuEl === undefined) return;
    void tick().then(() => {
      if (!closed && menuEl !== undefined && !menuEl.contains(document.activeElement)) {
        menuEl.focus();
      }
    });
  });

  function choose(action: MenuAction): void {
    const anchor = { x: place.left, y: place.top };
    close();
    returnFocus(opener);
    action.run(anchor);
    scheduleFocusReturn(opener);
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (closed) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      returnFocus(opener);
      return;
    }
    if (menuEl === undefined) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    const items = [...menuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"], [role="menuitemradio"]')];
    if (items.length === 0) return;
    event.preventDefault();
    const active = document.activeElement;
    const index = items.findIndex((item) => item === active);
    let next: number;
    if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = items.length - 1;
    } else if (event.key === "ArrowDown") {
      next = index < 0 ? 0 : (index + 1) % items.length;
    } else {
      next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length;
    }
    items[next]?.focus();
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    if (closed) return;
    const path = event.composedPath();
    if (trigger !== undefined && path.includes(trigger)) return;
    if (menuEl !== undefined && !path.includes(menuEl)) close();
  }}
  onkeydowncapture={handleKeydown}
/>

<!-- Focus moving elsewhere, as when a shortcut opens search, closes the menu; a window losing focus does not. -->
<div
  class="menu"
  role="menu"
  aria-label={label}
  tabindex="-1"
  onfocusout={(event) => {
    if (!closed && event.relatedTarget instanceof Node) {
      if (trigger !== undefined && trigger.contains(event.relatedTarget)) return;
      if (!event.currentTarget.contains(event.relatedTarget)) close();
    }
  }}
  style:left="{place.left}px"
  style:top="{place.top}px"
  bind:this={menuEl}
>
  {#each actions as action, index (action.id ?? `${index}:${action.label}`)}
    {#if action.dividerBefore === true}
      <div class="divider" role="separator"></div>
    {/if}
    <button
      type="button"
      role={action.checked !== undefined ? "menuitemradio" : "menuitem"}
      aria-checked={action.checked !== undefined ? action.checked : undefined}
      class="item"
      class:checked={action.checked === true}
      class:destructive={action.destructive === true}
      onclick={() => choose(action)}
    >
      {#if action.icon !== undefined}
        <Icon name={action.icon} />
      {/if}
      <span class="label">{action.label}</span>
      {#if action.checked === true}
        <span class="check" aria-hidden="true"><Icon name="check" /></span>
      {/if}
    </button>
  {/each}
</div>

<style>
  .menu {
    position: fixed;
    z-index: 80;
    min-width: 168px;
    padding: 4px;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 8px;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .menu:focus {
    outline: none;
  }

  .divider {
    height: 1px;
    margin: 4px -4px;
    background: var(--bg-4);
  }

  .item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 5px 8px;
    font-size: 1.25rem;
    font-weight: 500;
    color: var(--tx-2);
    background: transparent;
    border-radius: 5px;
    text-align: left;
    white-space: nowrap;
  }

  .label {
    flex: 1 1 auto;
  }

  .check {
    display: inline-flex;
    align-items: center;
    margin-left: 12px;
    color: var(--tx);
  }

  .item:hover,
  .item:focus-visible {
    color: var(--tx);
    background: var(--bg-3);
    outline: none;
  }

  .item.checked {
    color: var(--tx);
  }

  .item.destructive {
    color: var(--ember-text);
  }

  .item.destructive:hover,
  .item.destructive:focus-visible {
    background: var(--ember-tint);
    color: var(--ember-on-tint);
  }
</style>

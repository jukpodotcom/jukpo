<!-- Floating accessible context menu positioned inside the viewport. -->
<script lang="ts" module>
  import type { UiIconName } from "./Icon.svelte";

  export type MenuAction = {
    label: string;
    icon: UiIconName;
    destructive?: boolean;
    run: (at: { x: number; y: number }) => void;
  };
</script>

<script lang="ts">
  import { rememberOpener } from "../focus-return";
  import Icon from "./Icon.svelte";

  let {
    label,
    at,
    actions,
    onclose,
  }: {
    label: string;
    at: { x: number; y: number; edge?: "right" };
    actions: readonly MenuAction[];
    onclose: () => void;
  } = $props();

  const opener = document.activeElement;
  let menuEl = $state<HTMLElement | undefined>(undefined);
  let place = $state({ left: 0, top: 0 });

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

  function choose(action: MenuAction): void {
    const anchor = { x: place.left, y: place.top };
    onclose();
    action.run(anchor);
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    if (menuEl !== undefined && !event.composedPath().includes(menuEl)) onclose();
  }}
  onkeydown={(event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
    }
  }}
/>

<!-- Focus moving elsewhere, as when a shortcut opens search, closes the menu; a window losing focus does not. -->
<div
  class="menu"
  role="menu"
  aria-label={label}
  tabindex="-1"
  onfocusout={(event) => {
    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) onclose();
  }}
  style:left="{place.left}px"
  style:top="{place.top}px"
  bind:this={menuEl}
>
  {#each actions as action (action.label)}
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

<style>
  .menu {
    position: fixed;
    z-index: 40;
    min-width: 184px;
    padding: 5px;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 10px;
    box-shadow: var(--shadow);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .menu:focus {
    outline: none;
  }

  .item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 7px 10px;
    font-size: 13px;
    font-weight: 500;
    color: var(--tx-2);
    background: transparent;
    border-radius: 7px;
    text-align: left;
  }

  .item:hover,
  .item:focus-visible {
    color: var(--tx);
    background: var(--bg-3);
    outline: none;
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

<!-- Mobile top bar below the status-bar inset: optional back button naming where it leads, plus trailing actions. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  let {
    back,
    children,
  }: {
    back?: { to: string; onclick: () => void };
    children?: Snippet;
  } = $props();
</script>

<header class="bar">
  {#if back !== undefined}
    <button type="button" class="back" aria-label="Back to {back.to}" onclick={back.onclick}>
      <span class="chevron"><Icon name="chevron" /></span>
      <span class="to">{back.to}</span>
    </button>
  {/if}
  <div class="trailing">
    {@render children?.()}
  </div>
</header>

<style>
  .bar {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    min-height: calc(52px + env(safe-area-inset-top));
    padding: env(safe-area-inset-top) max(8px, env(safe-area-inset-right)) 0 max(8px, env(safe-area-inset-left));
    background: var(--bg);
  }

  .back {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    min-height: 44px;
    padding: 0 10px 0 4px;
    font-size: 1.6rem;
    font-weight: 500;
    color: var(--accent-text);
    background: transparent;
  }

  .back:active {
    background: var(--bg-2);
  }

  .chevron {
    display: grid;
    transform: rotate(180deg);
  }

  .chevron :global(svg) {
    width: 22px;
    height: 22px;
  }

  .to {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .trailing {
    display: flex;
    flex: none;
    gap: 4px;
    margin-left: auto;
  }

  .trailing :global(button) {
    display: grid;
    place-items: center;
    min-width: 44px;
    height: 44px;
    padding: 0;
    color: var(--tx-2);
    background: transparent;
    -webkit-tap-highlight-color: transparent;
  }

  .trailing :global(button:active) {
    background: var(--bg-2);
  }

  .trailing :global(svg) {
    width: 20px;
    height: 20px;
  }
</style>

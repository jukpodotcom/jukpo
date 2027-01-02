<!-- One tappable suggestion offered under a Page property field, sized for its layout. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";

  let {
    layout,
    children,
    ...handlers
  }: { layout: "desktop" | "mobile"; children: Snippet } & Pick<HTMLButtonAttributes, "onclick" | "onpointerdown"> =
    $props();
</script>

<button type="button" class="suggestion-chip {layout}" {...handlers}>{@render children()}</button>

<style>
  .suggestion-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    font-size: 1.15rem;
    color: var(--tx-2);
    background: var(--bg-3);
    border-radius: 4px;
  }

  .suggestion-chip:hover {
    color: var(--tx);
    background: var(--bg-4);
  }

  .suggestion-chip.mobile {
    min-height: 36px;
    padding: 6px 10px;
    font-size: 1.4rem;
  }
</style>

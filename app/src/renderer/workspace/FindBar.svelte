<!--
  Bar for finding words in the open Note: the words, which match is current out of how many, and buttons to step
  through them. Enter steps forward, Shift+Enter back, and Escape closes. It fills the width its container gives it,
  with touch-sized buttons in the mobile layout, whatever the pointer.
-->
<script lang="ts">
  import { tooltip } from "../tooltip.svelte";
  import Icon from "./Icon.svelte";

  let {
    words,
    current,
    total,
    onwords,
    onstep,
    onclose,
    layout,
  }: {
    words: string;
    /** Index of the current match, from 0, among `total`. */
    current: number;
    total: number;
    onwords: (words: string) => void;
    onstep: (by: 1 | -1) => void;
    onclose: () => void;
    layout: "desktop" | "mobile";
  } = $props();

  let input = $state<HTMLInputElement>();

  /** Focuses the bar with its words selected, ready to type over. */
  export function select(): void {
    input?.focus();
    input?.select();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === "Enter") onstep(event.shiftKey ? -1 : 1);
    else if (event.key === "Escape") onclose();
    else return;
    event.preventDefault();
  }
</script>

<div class="find {layout}" role="search" aria-label="Find in page">
  <Icon name="search" />
  <input
    bind:this={input}
    type="text"
    aria-label="Find in page"
    placeholder="Find in page"
    spellcheck="false"
    autocomplete="off"
    value={words}
    oninput={(event) => onwords(event.currentTarget.value)}
    {onkeydown}
  />
  <span class="count" role="status">
    {#if total > 0}{current + 1} of {total}{:else if words !== ""}No matches{/if}
  </span>
  <!-- Pressing a button leaves the keyboard in the field, so Enter keeps stepping. -->
  <button
    type="button"
    aria-label="Previous match"
    {@attach tooltip({ label: "Previous match", side: "bottom" })}
    disabled={total === 0}
    onmousedown={(event) => event.preventDefault()}
    onclick={() => onstep(-1)}
  >
    <Icon name="note" icon="chevron-up" />
  </button>
  <button
    type="button"
    aria-label="Next match"
    {@attach tooltip({ label: "Next match", side: "bottom" })}
    disabled={total === 0}
    onmousedown={(event) => event.preventDefault()}
    onclick={() => onstep(1)}
  >
    <Icon name="note" icon="chevron-down" />
  </button>
  <button
    type="button"
    aria-label="Close find"
    {@attach tooltip({ label: "Close", keys: "Esc", side: "bottom" })}
    onmousedown={(event) => event.preventDefault()}
    onclick={onclose}
  >
    <Icon name="close" />
  </button>
</div>

<style>
  .find {
    display: flex;
    align-items: center;
    gap: 2px;
    box-sizing: border-box;
    width: fit-content;
    max-width: 100%;
    min-width: 0;
    min-height: 34px;
    padding: 3px 4px 3px 8px;
    color: var(--tx-3);
    background: var(--bg-2);
    border-radius: 8px;
  }

  .find > :global(svg),
  .count,
  button {
    flex: none;
  }

  input[type="text"] {
    flex: 1 1 auto;
    width: 180px;
    min-width: 0;
    height: 26px;
    margin-left: 4px;
    padding: 0 8px;
    font-size: 1.25rem;
    color: var(--tx);
    background: var(--bg-3);
    border: 1px solid transparent;
    border-radius: 5px;
    outline: none;
  }

  input[type="text"]:focus {
    border-color: var(--accent);
  }

  .count {
    min-width: 72px;
    padding: 0 8px;
    font-size: 1.2rem;
    text-align: right;
    white-space: nowrap;
  }

  button {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  button :global(svg) {
    width: 14px;
    height: 14px;
  }

  button:hover:not(:disabled) {
    color: var(--tx);
    background: var(--bg-3);
  }

  button:disabled {
    opacity: 0.4;
  }

  .find.mobile {
    flex: 1 1 auto;
    min-height: 52px;
    padding: 4px 2px 4px 12px;
    border-radius: 12px;
  }

  /* The field gives up width to the count and buttons, never they to it. */
  .mobile input[type="text"] {
    flex: 1;
    width: 0;
    height: 44px;
    min-height: 44px;
    font-size: 1.6rem;
    border-radius: 8px;
  }

  .mobile .count {
    min-width: 0;
    padding: 0 4px 0 8px;
    font-size: 1.3rem;
  }

  .mobile button {
    width: 44px;
    height: 44px;
    border-radius: 8px;
    -webkit-tap-highlight-color: transparent;
  }

  .mobile button :global(svg) {
    width: 18px;
    height: 18px;
  }

  .mobile button:hover:not(:disabled) {
    background: none;
  }

  .mobile button:active:not(:disabled) {
    color: var(--tx);
    background: var(--bg-3);
  }
</style>

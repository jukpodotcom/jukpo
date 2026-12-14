<!--
  Floating bar for finding words in the open Note: the words, which match is current out of how many, and buttons to
  step through them. Enter steps forward, Shift+Enter back, and Escape closes.
-->
<script lang="ts">
  import Icon from "./Icon.svelte";

  let {
    words,
    current,
    total,
    onwords,
    onstep,
    onclose,
  }: {
    words: string;
    /** Index of the current match, from 0, among `total`. */
    current: number;
    total: number;
    onwords: (words: string) => void;
    onstep: (by: 1 | -1) => void;
    onclose: () => void;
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

<div class="find" role="search" aria-label="Find in note">
  <Icon name="search" />
  <input
    bind:this={input}
    type="text"
    aria-label="Find in note"
    placeholder="Find in note"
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
    title="Previous match"
    disabled={total === 0}
    onmousedown={(event) => event.preventDefault()}
    onclick={() => onstep(-1)}
  >
    <Icon name="note" icon="chevron-up" />
  </button>
  <button
    type="button"
    aria-label="Next match"
    title="Next match"
    disabled={total === 0}
    onmousedown={(event) => event.preventDefault()}
    onclick={() => onstep(1)}
  >
    <Icon name="note" icon="chevron-down" />
  </button>
  <button
    type="button"
    aria-label="Close find"
    title="Close"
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
    min-height: 36px;
    padding: 4px 4px 4px 10px;
    color: var(--tx-3);
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 9px;
    box-shadow: var(--dialog-shadow);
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
    font-size: 13px;
    color: var(--tx);
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 6px;
    outline: none;
  }

  input[type="text"]:focus {
    border-color: var(--accent);
  }

  .count {
    min-width: 72px;
    padding: 0 8px;
    font-size: 12px;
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
    background: var(--bg-2);
  }

  button:disabled {
    opacity: 0.4;
  }
</style>

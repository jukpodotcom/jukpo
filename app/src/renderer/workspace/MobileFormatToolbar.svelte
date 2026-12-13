<!-- Touch formatting toolbar docked above the on-screen keyboard; tapping it never takes focus from the editor. -->
<script lang="ts">
  import type { Formatting } from "./editor-extensions";
  import Icon from "./Icon.svelte";

  let { formatting }: { formatting: Formatting } = $props();

  let bar = $state<HTMLDivElement>();
  let overKeyboard = $state(false);

  // The layout viewport keeps its height when the keyboard opens; the visual viewport shrinks above it.
  $effect(() => {
    const viewport = window.visualViewport;
    const element = bar;
    if (viewport === null || element === undefined) return;
    const dock = (): void => {
      const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      element.style.setProperty("--keyboard-inset", `${Math.round(inset)}px`);
      overKeyboard = inset > 0;
    };
    dock();
    viewport.addEventListener("resize", dock);
    viewport.addEventListener("scroll", dock);
    return () => {
      viewport.removeEventListener("resize", dock);
      viewport.removeEventListener("scroll", dock);
    };
  });
</script>

<div
  bind:this={bar}
  class="toolbar"
  class:over-keyboard={overKeyboard}
  role="toolbar"
  aria-label="Formatting"
  tabindex="-1"
  onpointerdown={(event) => event.preventDefault()}
>
  <div class="buttons">
    <button type="button" aria-label="Undo" disabled={!formatting.canUndo} onclick={() => formatting.undo()}>
      <Icon name="note" icon="undo2" />
    </button>
    <button type="button" aria-label="Redo" disabled={!formatting.canRedo} onclick={() => formatting.redo()}>
      <Icon name="note" icon="redo2" />
    </button>
    {#each formatting.formats as format (format.name)}
      {#if format.name === "bold" || format.name === "heading1" || format.name === "bulletList"}
        <span class="divider" aria-hidden="true"></span>
      {/if}
      <button
        type="button"
        aria-label={format.label}
        aria-pressed={format.active}
        onclick={() => formatting.toggle(format.name)}
      >
        <Icon name="note" icon={format.icon} />
      </button>
    {/each}
  </div>
</div>

<style>
  .toolbar {
    position: fixed;
    right: 0;
    bottom: var(--keyboard-inset, 0px);
    left: 0;
    z-index: 20;
    padding: 4px max(8px, env(safe-area-inset-right)) max(4px, env(safe-area-inset-bottom))
      max(8px, env(safe-area-inset-left));
    background: var(--bg);
    border-top: 1px solid var(--bg-4);
    box-shadow: 0 -2px 12px light-dark(rgb(26 21 18 / 0.06), rgb(0 0 0 / 0.35));
  }

  /* The keyboard already covers the home-indicator area. */
  .toolbar.over-keyboard {
    padding-bottom: 4px;
  }

  .buttons {
    display: flex;
    align-items: center;
    gap: 2px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
  }

  .buttons::-webkit-scrollbar {
    display: none;
  }

  button {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    color: var(--tx-2);
    background: transparent;
    border: none;
    border-radius: 10px;
    touch-action: manipulation;
  }

  button :global(svg) {
    width: 20px;
    height: 20px;
  }

  button[aria-pressed="true"] {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  button:disabled {
    color: var(--tx-5);
  }

  button:not(:disabled):active {
    background: var(--bg-3);
  }

  .divider {
    flex: none;
    width: 1px;
    height: 24px;
    margin: 0 4px;
    background: var(--bg-4);
  }
</style>

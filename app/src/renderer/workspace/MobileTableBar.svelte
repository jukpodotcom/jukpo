<!--
  Mobile bar of touch-sized actions for the Table holding the cursor, shown above the formatting toolbar: add rows and
  columns on either side, delete them, toggle the header row, or delete the Table. It scrolls sideways when narrow.
-->
<script lang="ts">
  import type { ChainedCommands, Editor } from "@tiptap/core";
  import Icon from "./Icon.svelte";

  let { editor }: { editor: Editor } = $props();

  type Action = {
    label: string;
    /** What the button shows beside its icon; `label` names it in full. */
    short: string;
    icon: string;
    destructive?: true;
    run: (chain: ChainedCommands) => ChainedCommands;
  };

  const actions: Action[] = [
    { label: "Add row above", short: "Row above", icon: "between-horizontal-start", run: (c) => c.addRowBefore() },
    { label: "Add row below", short: "Row below", icon: "between-horizontal-end", run: (c) => c.addRowAfter() },
    { label: "Delete row", short: "Row", icon: "trash2", destructive: true, run: (c) => c.deleteRow() },
    { label: "Add column left", short: "Column left", icon: "between-vertical-start", run: (c) => c.addColumnBefore() },
    { label: "Add column right", short: "Column right", icon: "between-vertical-end", run: (c) => c.addColumnAfter() },
    { label: "Delete column", short: "Column", icon: "trash", destructive: true, run: (c) => c.deleteColumn() },
    { label: "Toggle header row", short: "Header", icon: "panel-top", run: (c) => c.toggleHeaderRow() },
  ];
</script>

<!-- Pressing a button must not take focus from the editor, or the soft keyboard would drop and the cursor with it. -->
<div class="bar" role="toolbar" aria-label="Table" tabindex="-1" onmousedown={(event) => event.preventDefault()}>
  {#each actions as action (action.label)}
    <button
      type="button"
      aria-label={action.label}
      class:destructive={action.destructive}
      onclick={() => action.run(editor.chain().focus()).run()}
    >
      <Icon name="note" icon={action.icon} />
      <span>{action.short}</span>
    </button>
  {/each}
  <span class="divider" aria-hidden="true"></span>
  <button
    type="button"
    class="destructive"
    aria-label="Delete table"
    onclick={() => editor.chain().focus().deleteTable().run()}
  >
    <Icon name="note" icon="table" />
    <span>Table</span>
  </button>
</div>

<style>
  .bar {
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
    padding: 0 max(8px, env(safe-area-inset-right)) 0 max(8px, env(safe-area-inset-left));
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    background: var(--bg);
    border-top: 1px solid var(--bg-4);
  }

  .bar::-webkit-scrollbar {
    display: none;
  }

  .bar:focus {
    outline: none;
  }

  button {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    min-width: 44px;
    min-height: 44px;
    padding: 0 10px;
    font-size: 1.3rem;
    font-weight: 500;
    color: var(--tx-2);
    white-space: nowrap;
    background: none;
    border-radius: 8px;
    -webkit-tap-highlight-color: transparent;
  }

  button :global(svg) {
    width: 17px;
    height: 17px;
    color: var(--tx-3);
  }

  button:active {
    background: var(--bg-2);
  }

  .destructive,
  .destructive :global(svg) {
    color: var(--ember-text);
  }

  .divider {
    flex: none;
    width: 1px;
    height: 20px;
    margin: 0 4px;
    background: var(--bg-4);
  }
</style>

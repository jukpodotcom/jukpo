<!--
  Mobile sheet for adding a Block at the cursor, such as a Callout, Table, Page link, or picture: the touch stand-in for
  the "/" menu's rows that the formatting toolbar has no button for.
-->
<script lang="ts">
  import type { Editor } from "@tiptap/core";
  import { untrack } from "svelte";
  import { insertableBlocks, type SlashItem } from "../editor/slash-menu";
  import BottomSheet from "./BottomSheet.svelte";
  import Icon from "./Icon.svelte";

  let {
    editor,
    onclose,
  }: {
    editor: Editor;
    /** Closes the sheet and focuses `editor` again, within the tap, so the soft keyboard stays up. */
    onclose: () => void;
  } = $props();

  // The cursor stays put while the sheet is open, so what fits there is read once.
  const items = untrack(() => insertableBlocks(editor));

  // Synchronous with the tap, so the soft keyboard and any file picker the Block asks for may still open.
  function insert(item: SlashItem): void {
    onclose();
    item.insert(editor.chain().focus()).run();
  }
</script>

<BottomSheet label="Insert block" {onclose}>
  <div class="rows" role="menu" aria-label="Insert block">
    {#each items as item (item.label)}
      <button type="button" role="menuitem" onclick={() => insert(item)}>
        <span class="icon"><Icon name="note" icon={item.icon} /></span>
        <span class="label">{item.label}</span>
      </button>
    {/each}
  </div>
</BottomSheet>

<style>
  .rows {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 12px;
  }

  button {
    display: flex;
    flex: none;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    padding: 0 16px 0 12px;
    font-size: 1.6rem;
    font-weight: 500;
    color: var(--tx);
    text-align: left;
    background: transparent;
    -webkit-tap-highlight-color: transparent;
  }

  button + button {
    border-top: 1px solid var(--bg-3);
  }

  button:active {
    background: var(--bg-3);
  }

  .icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 32px;
    height: 32px;
    color: var(--tx-3);
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 8px;
  }

  .icon :global(svg) {
    width: 17px;
    height: 17px;
  }
</style>

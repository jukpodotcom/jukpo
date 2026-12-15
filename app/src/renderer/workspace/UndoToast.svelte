<!-- Desktop's toast offering to undo the last move to Trash, for as long as the Undo toast state keeps it. -->
<script lang="ts">
  import type { TreeItem } from "../../bridge";
  import type { createUndoToast } from "../undo-toast.svelte";
  import Icon from "./Icon.svelte";

  let {
    toast,
    onrestore,
  }: {
    toast: ReturnType<typeof createUndoToast>;
    onrestore: (item: TreeItem) => void;
  } = $props();
</script>

{#if toast.current !== undefined}
  {@const entry = toast.current}
  <div class="undo-toast" role="status" aria-live="polite">
    <span>Moved "{entry.label}" to Trash</span>
    <button
      type="button"
      class="undo-btn"
      onclick={() => {
        const item = toast.take();
        if (item !== undefined) onrestore(item);
      }}
    >
      Undo
    </button>
    <button type="button" class="undo-close" aria-label="Dismiss" onclick={() => toast.clear()}>
      <Icon name="close" />
    </button>
  </div>
{/if}

<style>
  .undo-toast {
    position: fixed;
    bottom: 20px;
    left: 50%;
    z-index: 40;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px 8px 14px;
    font-size: 13px;
    color: var(--tx);
    background: var(--bg-3);
    border-radius: 10px;
  }

  .undo-btn {
    padding: 4px 10px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--accent-text);
    background: var(--accent-tint);
    border-radius: 6px;
  }

  .undo-btn:hover {
    filter: brightness(1.05);
  }

  .undo-close {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .undo-close:hover {
    color: var(--tx);
    background: var(--bg-4);
  }
</style>

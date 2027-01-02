<!--
  DeleteSpace: the Owner deletes a Space for good (D1, D2), typing its name first, so a slip never takes every Member's
  copy with it.
-->
<script lang="ts">
  import type { SpaceSummary } from "../../bridge";
  import SpaceDialog from "./SpaceDialog.svelte";

  let {
    space,
    ondelete,
    onclose,
  }: {
    space: SpaceSummary;
    ondelete: () => Promise<void>;
    onclose: () => void;
  } = $props();

  let typed = $state("");
  let busy = $state(false);
  let errorMessage = $state<string>();
  const matches = $derived(typed.trim() === space.name.trim());

  async function confirm(): Promise<void> {
    if (busy || !matches) return;
    busy = true;
    errorMessage = undefined;
    try {
      await ondelete();
      onclose();
    } catch (error: unknown) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }
</script>

<SpaceDialog title="Delete space" subtitle={space.name} width={420} {onclose}>
  <p>Permanently delete <strong>{space.name}</strong> with all of its pages, folders, and attachments?</p>
  <p>This can't be undone.</p>
  {#if space.shared}
    <p class="warning">Everyone you've shared it with loses access right away.</p>
  {/if}
  <form
    class="confirm"
    onsubmit={(event) => {
      event.preventDefault();
      void confirm();
    }}
  >
    <label for="delete-confirm">Type <strong>{space.name}</strong> to confirm</label>
    <input id="delete-confirm" type="text" autocomplete="off" bind:value={typed} disabled={busy} data-autofocus />
  </form>
  {#if errorMessage !== undefined}
    <p class="alert" role="alert">{errorMessage}</p>
  {/if}

  {#snippet footer()}
    <button type="button" class="quiet" onclick={onclose}>Cancel</button>
    <button type="button" class="danger" disabled={busy || !matches} onclick={() => void confirm()}>
      Delete space
    </button>
  {/snippet}
</SpaceDialog>

<style>
  p {
    margin: 0;
  }

  .warning {
    margin-top: 0;
  }

  strong {
    font-weight: 600;
    color: var(--tx);
  }

  .confirm {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  label {
    font-size: 1.2rem;
    color: var(--tx-2);
  }
</style>

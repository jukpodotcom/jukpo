<!-- A Page's icon beside its title: a button that asks for a new icon below itself, or a still icon when read-only. -->
<script lang="ts">
  import { tooltip } from "../tooltip.svelte";
  import Icon from "./Icon.svelte";

  let {
    icon,
    onpick,
  }: {
    icon: string | null;
    /** Asks for a new icon at the point just below the button; without it, the icon cannot be changed. */
    onpick?: (at: { x: number; y: number }) => void;
  } = $props();
</script>

{#if onpick !== undefined}
  <button
    type="button"
    class="note-icon-btn"
    aria-label="Change page icon"
    {@attach tooltip("Change icon")}
    onclick={(event) => {
      const { left, bottom } = event.currentTarget.getBoundingClientRect();
      onpick({ x: left, y: bottom + 6 });
    }}
  >
    <Icon name="note" {icon} />
  </button>
{:else}
  <span class="note-icon-static" aria-hidden="true">
    <Icon name="note" {icon} />
  </span>
{/if}

<style>
  .note-icon-btn,
  .note-icon-static {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    margin-left: -3px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
    border: none;
    border-radius: 6px;
    flex: none;
  }

  .note-icon-btn :global(svg),
  .note-icon-static :global(svg) {
    width: 20px;
    height: 20px;
  }

  .note-icon-btn:hover {
    color: var(--tx);
    background: var(--bg-2);
  }
</style>

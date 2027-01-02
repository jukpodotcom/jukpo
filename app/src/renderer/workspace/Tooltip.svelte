<!-- Global Flynt hover/focus tooltip anchored to the hovered control and clamped within the viewport. -->
<script lang="ts">
  import { clearTooltip, tooltipState } from "../tooltip.svelte";

  let tipEl = $state<HTMLDivElement | undefined>(undefined);
  let pos = $state<{ left: number; top: number } | undefined>(undefined);

  const tip = $derived(tooltipState.current);

  $effect(() => {
    if (tip === undefined || tipEl === undefined) {
      pos = undefined;
      return;
    }
    const { width, height } = tipEl.getBoundingClientRect();
    const { rect, side } = tip;
    const gap = 6;
    let left = rect.left + rect.width / 2 - width / 2;
    let top = rect.top - height - gap;

    if (side === "right") {
      left = rect.right + gap;
      top = rect.top + rect.height / 2 - height / 2;
    } else if (side === "bottom" || top < 8) {
      top = rect.bottom + gap;
    }

    if (top + height > window.innerHeight - 8) {
      top = rect.top - height - gap;
    }

    pos = {
      left: Math.max(8, Math.min(left, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(top, window.innerHeight - height - 8)),
    };
  });

  // Scroll events on inner panes (.note-surface, .tree) do not bubble, so listen in the capture phase.
  $effect(() => {
    window.addEventListener("scroll", clearTooltip, true);
    return () => {
      window.removeEventListener("scroll", clearTooltip, true);
    };
  });
</script>

<svelte:window onblur={clearTooltip} />

{#if tip !== undefined}
  <div
    bind:this={tipEl}
    class="tooltip"
    class:ready={pos !== undefined}
    role="tooltip"
    style:left="{pos?.left ?? 0}px"
    style:top="{pos?.top ?? 0}px"
  >
    <span class="name">{tip.label}</span>
    {#if tip.keys !== undefined}
      <kbd>{tip.keys}</kbd>
    {/if}
  </div>
{/if}

<style>
  .tooltip {
    position: fixed;
    z-index: 95;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    max-width: calc(100vw - 16px);
    padding: 4px 8px;
    font-size: 1.2rem;
    line-height: 1.3;
    color: var(--bg);
    white-space: nowrap;
    background: var(--tx);
    border-radius: 6px;
    pointer-events: none;
    visibility: hidden;
  }

  .tooltip.ready {
    visibility: visible;
  }

  .name {
    min-width: 0;
    overflow: hidden;
    font-weight: 500;
    text-overflow: ellipsis;
  }

  kbd {
    flex: none;
    font-family: var(--mono);
    font-size: 1.05rem;
    color: color-mix(in srgb, var(--bg) 70%, transparent);
  }
</style>

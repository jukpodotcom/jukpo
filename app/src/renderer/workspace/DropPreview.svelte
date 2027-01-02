<!-- The dashed overlay showing which part of a pane a dragged Tab or Page would take, and what dropping it does. -->
<script lang="ts">
  import type { PaneDropPreview } from "./pane-drop.svelte";

  let { preview }: { preview: PaneDropPreview } = $props();
</script>

<div class="split-drop-preview zone-{preview.zone}" aria-hidden="true">
  <span>
    {preview.label}
  </span>
</div>

<style>
  .split-drop-preview {
    position: absolute;
    z-index: 5;
    display: grid;
    place-items: center;
    pointer-events: none;
    font-size: 1.3rem;
    font-weight: 600;
    color: var(--accent-text);
    background: color-mix(in srgb, var(--accent-tint) 75%, transparent);
    border: 2px dashed var(--accent);
    border-radius: 10px;
  }

  .split-drop-preview.zone-left {
    inset: 10px 50% 10px 10px;
  }

  .split-drop-preview.zone-right {
    inset: 10px 10px 10px 50%;
  }

  .split-drop-preview.zone-top {
    inset: 10px 10px 50% 10px;
  }

  .split-drop-preview.zone-bottom {
    inset: 50% 10px 10px 10px;
  }

  .split-drop-preview.zone-center {
    inset: 10px;
  }
</style>

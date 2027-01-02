<!--
  The quiet strip at the top of a Space's sheet saying why it can't be edited: its Owner was deleted (D4), it was lost
  (M14), or the Server refused offline edits (N13), offering to review what wasn't saved.
-->
<script lang="ts">
  import type { SpaceSummary } from "../../bridge";
  import type { SpaceBanner } from "../space-access";
  import Icon from "./Icon.svelte";

  let {
    banner,
    space,
    onreview,
  }: {
    banner: NonNullable<SpaceBanner>;
    space: SpaceSummary;
    onreview: () => void;
  } = $props();

  const messages: Record<NonNullable<SpaceBanner>["kind"], string> = {
    lost: "You no longer have access to this space. Save any unsaved changes before it's removed from this device.",
    held:
      "This space's owner was deleted, so it's read-only. An admin can undo that within 7 days; " +
      "otherwise the space is deleted.",
    "refused-read-only":
      "You're a reader here now, so your offline edits weren't saved. Export them, then discard them.",
    "refused-notes": "Some offline edits weren't saved because their pages were erased or replaced.",
  };
  const warns = $derived(banner.kind !== "held");
</script>

<div class="banner" class:warns role="status">
  <span class="message">
    <span class="mark" aria-hidden="true"><Icon name={warns ? "warning" : "info"} /></span>
    <span>{messages[banner.kind]}</span>
  </span>
  {#if space.hasRefusedEdits}
    <button type="button" class="review" onclick={onreview}>Review unsaved changes</button>
  {/if}
</div>

<style>
  .banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    margin: 10px 16px 0;
    padding: 7px 8px 7px 10px;
    font-size: 1.25rem;
    line-height: 1.4;
    color: var(--delft-on-tint);
    background: var(--delft-tint);
    border-radius: 8px;
    flex: none;
  }

  .banner.warns {
    color: var(--clay-text);
    background: var(--clay-tint);
  }

  .message {
    display: flex;
    flex: 1 1 260px;
    gap: 8px;
    min-width: 0;
  }

  .mark {
    display: grid;
    place-items: center;
    flex: none;
    height: 1.4em;
  }

  .review {
    flex: none;
    margin-left: auto;
    padding: 3px 9px;
    font-size: 1.2rem;
    font-weight: 600;
    color: inherit;
    background: transparent;
    border: 1px solid currentColor;
    border-radius: 6px;
  }

  .review:hover {
    background: color-mix(in srgb, currentColor 10%, transparent);
  }

  @media (max-width: 520px), (pointer: coarse) {
    .review {
      min-height: 44px;
      padding-inline: 12px;
    }
  }
</style>

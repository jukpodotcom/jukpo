<!--
  A pane's path row: Back and Forward, then the overviews leading to what the pane shows, ending in its name, with the
  Read-only mark, Version history, and the Comments toggle at the far end.
-->
<script lang="ts" module>
  /** A step on the path that opens its Space or Folder overview. */
  export type PathCrumb = { readonly id: string; readonly name: string; readonly onopen: () => void };

  /** The Page's Comments panel toggle, with how many threads are open. */
  export type PathComments = { readonly openCount: number; readonly open: boolean; readonly ontoggle: () => void };

  export type PathHistory = {
    readonly canBack: boolean;
    readonly canForward: boolean;
    readonly onback: () => void;
    readonly onforward: () => void;
  };
</script>

<script lang="ts">
  import { modKeyLabel, tooltip } from "../tooltip.svelte";
  import Icon from "./Icon.svelte";

  let {
    label,
    history,
    crumbs = [],
    current,
    readOnly = false,
    onversions,
    comments,
  }: {
    label: string;
    history?: PathHistory;
    crumbs?: readonly PathCrumb[];
    /** The name of what the pane shows; an empty pane has none. */
    current?: string;
    /** Marks a Reader's view, where nothing else says why the Page can't be changed. */
    readOnly?: boolean;
    /** Opens the Page's Version history. */
    onversions?: () => void;
    comments?: PathComments;
  } = $props();

  const modKey = modKeyLabel();

  let commentsToggle = $state<HTMLButtonElement>();
  let commentsWereOpen = false;

  // Closing the panel from inside removes whatever had focus there, so keyboard focus returns to this toggle.
  $effect(() => {
    const open = comments?.open === true;
    const closed = commentsWereOpen && !open;
    commentsWereOpen = open;
    if (closed && (document.activeElement === null || document.activeElement === document.body)) {
      commentsToggle?.focus({ preventScroll: true });
    }
  });
</script>

<nav class="crumb-row" aria-label={label}>
  {#if history !== undefined}
    <div class="history">
      <button
        type="button"
        aria-label="Back"
        {@attach tooltip({ label: "Back", keys: `${modKey}[`, side: "bottom" })}
        disabled={!history.canBack}
        onclick={history.onback}
      >
        <Icon name="note" icon="chevron-left" />
      </button>
      <button
        type="button"
        aria-label="Forward"
        {@attach tooltip({ label: "Forward", keys: `${modKey}]`, side: "bottom" })}
        disabled={!history.canForward}
        onclick={history.onforward}
      >
        <Icon name="note" icon="chevron-right" />
      </button>
    </div>
  {/if}
  {#each crumbs as crumb, index (crumb.id)}
    {#if index > 0}<span class="crumb-sep" aria-hidden="true"><Icon name="chevron" /></span>{/if}
    <button type="button" class="crumb crumb-btn" aria-label="Open {crumb.name} overview" onclick={crumb.onopen}>
      {crumb.name}
    </button>
  {/each}
  {#if current !== undefined}
    {#if crumbs.length > 0}<span class="crumb-sep" aria-hidden="true"><Icon name="chevron" /></span>{/if}
    <span class="crumb current">{current}</span>
  {/if}
  {#if readOnly || onversions !== undefined || comments !== undefined}
    <div class="trailing">
      {#if readOnly}
        <span class="read-only"><Icon name="lock" /> Read-only</span>
      {/if}
      {#if onversions !== undefined}
        <button
          type="button"
          class="tool"
          aria-label="Version history"
          {@attach tooltip({ label: "Version history", side: "bottom" })}
          onclick={onversions}
        >
          <Icon name="history" />
        </button>
      {/if}
      {#if comments !== undefined}
        <button
          bind:this={commentsToggle}
          type="button"
          class="tool"
          aria-label={comments.openCount > 0 ? `Comments (${comments.openCount} open)` : "Comments"}
          aria-pressed={comments.open}
          {@attach tooltip({ label: "Comments", side: "bottom" })}
          onclick={comments.ontoggle}
        >
          <Icon name="comment" />
          {#if comments.openCount > 0}<span class="count">{comments.openCount}</span>{/if}
        </button>
      {/if}
    </div>
  {/if}
</nav>

<style>
  .crumb-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 12px 18px 0;
    font-size: 1.2rem;
    color: var(--tx-4);
    flex: none;
  }

  .history {
    display: flex;
    gap: 2px;
    margin: -4px 6px -4px -6px;
  }

  .trailing {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: -4px -6px -4px auto;
  }

  .read-only {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 7px;
    font-size: 1.1rem;
    font-weight: 500;
    color: var(--tx-3);
    background: var(--bg-2);
    border-radius: 5px;
  }

  .read-only :global(svg) {
    width: 11px;
    height: 11px;
  }

  .tool {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 6px;
    font-size: 1.15rem;
    font-weight: 600;
    color: var(--tx-3);
    background: none;
  }

  .tool :global(svg) {
    width: 15px;
    height: 15px;
  }

  .tool:hover {
    color: var(--tx);
    background: var(--bg-2);
  }

  .tool[aria-pressed="true"] {
    color: var(--tx);
    background: var(--bg-3);
  }

  .count {
    font-variant-numeric: tabular-nums;
  }

  .history button {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .history button :global(svg) {
    width: 15px;
    height: 15px;
  }

  .history button:hover:not(:disabled) {
    color: var(--tx);
    background: var(--bg-2);
  }

  .history button:disabled {
    opacity: 0.35;
  }

  .crumb.current {
    color: var(--tx-2);
  }

  .crumb-btn {
    padding: 1px 5px;
    margin-inline: -5px;
    font: inherit;
    color: inherit;
    background: none;
    border-radius: 5px;
  }

  .crumb-btn:hover {
    color: var(--tx);
    background: var(--bg-2);
  }

  .crumb-sep {
    display: inline-flex;
    align-items: center;
    opacity: 0.6;
  }

  .crumb-sep :global(svg) {
    width: 12px;
    height: 12px;
  }
</style>

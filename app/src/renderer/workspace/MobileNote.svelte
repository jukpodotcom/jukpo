<!-- Mobile Note pane: path, Icon, and title until the rich editor arrives in S2.8b. -->
<script lang="ts">
  import type { FolderSummary, NoteSummary, SpaceSummary } from "../../bridge";
  import { ancestorsOf, noteDisplayTitle } from "../tree";
  import Icon from "./Icon.svelte";
  import MobileBar from "./MobileBar.svelte";

  let {
    space,
    folders,
    note,
    canEdit,
    back,
    onpickicon,
  }: {
    space: SpaceSummary;
    folders: readonly FolderSummary[];
    note: NoteSummary;
    canEdit: boolean;
    back: { to: string; onclick: () => void };
    onpickicon: () => void;
  } = $props();

  const title = $derived(noteDisplayTitle(note.title));
  const path = $derived([
    space.name,
    ...ancestorsOf(folders, note.parentId).flatMap((id) =>
      folders.filter((folder) => folder.id === id).map((folder) => folder.name),
    ),
  ]);
</script>

<MobileBar {back} />

<article class="scroll">
  <nav class="crumbs" aria-label="Note path">
    {#each path as name, index (index)}
      <span class="crumb">{name}</span>
      <span class="sep" aria-hidden="true"><Icon name="chevron" /></span>
    {/each}
    <span class="crumb current">{title}</span>
  </nav>

  <div class="heading">
    {#if canEdit}
      <button type="button" class="icon-btn" aria-label="Change note icon" onclick={onpickicon}>
        <Icon name="note" icon={note.icon} />
      </button>
    {:else}
      <span class="icon-btn" aria-hidden="true"><Icon name="note" icon={note.icon} /></span>
    {/if}
    <h1>{title}</h1>
  </div>
  <p class="hint">Rich collaborative editing arrives in S2.8b.</p>
</article>

<style>
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px max(20px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom))
      max(20px, env(safe-area-inset-left));
  }

  .crumbs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    margin-bottom: 18px;
    font-size: 13px;
    color: var(--tx-4);
  }

  .crumb {
    overflow-wrap: anywhere;
  }

  .crumb.current {
    color: var(--tx-2);
  }

  .sep {
    display: inline-flex;
    opacity: 0.6;
  }

  .sep :global(svg) {
    width: 12px;
    height: 12px;
  }

  .heading {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    margin-bottom: 12px;
  }

  .icon-btn {
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    padding: 0;
    color: var(--tx-3);
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 12px;
  }

  button.icon-btn:active {
    background: var(--bg-3);
  }

  .icon-btn :global(svg) {
    width: 28px;
    height: 28px;
  }

  h1 {
    overflow-wrap: anywhere;
    font-size: 28px;
  }

  .hint {
    margin: 0;
    font-size: 14px;
    color: var(--tx-4);
  }
</style>

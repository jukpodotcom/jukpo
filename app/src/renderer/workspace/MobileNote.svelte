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
    align-items: center;
    gap: 10px;
    margin-bottom: 14px;
  }

  .icon-btn {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    margin-left: -6px;
    padding: 0;
    color: var(--tx-2);
    background: transparent;
    border-radius: 10px;
  }

  button.icon-btn:active {
    background: var(--bg-2);
  }

  .icon-btn :global(svg) {
    width: 28px;
    height: 28px;
  }

  .icon-btn :global(.icon-emoji) {
    font-size: 28px;
    line-height: 1;
  }

  h1 {
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
    font-size: 26px;
    line-height: 1.2;
  }

  .hint {
    margin: 0;
    font-size: 14px;
    color: var(--tx-4);
  }
</style>

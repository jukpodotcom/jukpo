<!-- Mobile Note pane: path, Icon, and the collaborative editor with its keyboard-docked formatting toolbar. -->
<script lang="ts">
  import type { FolderSummary, NoteSummary, SpaceSummary } from "../../bridge";
  import type { OpenNotes } from "../open-notes";
  import { ancestorsOf, noteDisplayTitle } from "../tree";
  import Icon from "./Icon.svelte";
  import MobileBar from "./MobileBar.svelte";
  import MobileFormatToolbar from "./MobileFormatToolbar.svelte";
  import NoteEditor from "./NoteEditor.svelte";

  let {
    notes,
    accountId,
    space,
    folders,
    note,
    canEdit,
    back,
    onpickicon,
  }: {
    notes: OpenNotes;
    accountId: string;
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

<article class="scroll" class:with-toolbar={canEdit}>
  <nav class="crumbs" aria-label="Note path">
    {#each path as name, index (index)}
      <span class="crumb">{name}</span>
      <span class="sep" aria-hidden="true"><Icon name="chevron" /></span>
    {/each}
    <span class="crumb current">{title}</span>
  </nav>

  {#if canEdit}
    <button type="button" class="icon-btn" aria-label="Change note icon" onclick={onpickicon}>
      <Icon name="note" icon={note.icon} />
    </button>
  {:else}
    <span class="icon-btn" aria-hidden="true"><Icon name="note" icon={note.icon} /></span>
  {/if}
  {#key `${accountId}\n${space.id}\n${note.id}`}
    <NoteEditor {notes} {accountId} spaceId={space.id} noteId={note.id} {canEdit}>
      {#snippet toolbar(formatting)}
        <MobileFormatToolbar {formatting} />
      {/snippet}
    </NoteEditor>
  {/key}
</article>

<style>
  .scroll {
    --note-body-size: 16px;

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

  .scroll.with-toolbar {
    padding-bottom: calc(76px + env(safe-area-inset-bottom));
  }

  .icon-btn {
    display: grid;
    margin-bottom: 8px;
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
</style>

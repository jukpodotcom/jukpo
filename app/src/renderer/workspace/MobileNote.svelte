<!--
  Mobile Note pane: the shared Note editor in its mobile layout, under a back bar with find, any Space state notice,
  and the Note's path.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Bridge, FolderSummary, NoteSummary, SpaceSummary } from "../../bridge";
  import type { OpenNotes } from "../open-notes";
  import { showsReadOnlyTag } from "../space-access";
  import { ancestorsOf, noteDisplayTitle } from "../tree";
  import Icon from "./Icon.svelte";
  import MobileBar from "./MobileBar.svelte";
  import NoteEditor from "./NoteEditor.svelte";

  let {
    notes,
    bridge,
    accountId,
    space,
    folders,
    spaceNotes,
    note,
    canEdit,
    back,
    notice,
    onpickicon,
    ontitle,
    onerror,
    onopennote,
    oncreatepage,
  }: {
    notes: OpenNotes;
    bridge: Pick<Bridge, "attachments" | "comments" | "index" | "web">;
    accountId: string;
    space: SpaceSummary;
    folders: readonly FolderSummary[];
    spaceNotes: readonly NoteSummary[];
    note: NoteSummary;
    canEdit: boolean;
    back: { to: string; onclick: () => void };
    /** Why the Space can't be edited, shown under the bar (D4, M14, N13). */
    notice?: Snippet;
    onpickicon: () => void;
    ontitle: (noteId: string, title: string | null) => void;
    onerror: (error: unknown) => void;
    onopennote: (noteId: string) => void;
    oncreatepage: () => Promise<string | undefined>;
  } = $props();

  const path = $derived([
    space.name,
    ...ancestorsOf(folders, note.parentId).flatMap((id) =>
      folders.filter((folder) => folder.id === id).map((folder) => folder.name),
    ),
  ]);

  let editor = $state<NoteEditor>();
</script>

<MobileBar {back}>
  <button type="button" aria-label="Find in page" onclick={() => editor?.openFind()}>
    <Icon name="search" />
  </button>
</MobileBar>
{@render notice?.()}

<NoteEditor
  bind:this={editor}
  layout="mobile"
  {notes}
  {bridge}
  {accountId}
  spaceId={space.id}
  noteId={note.id}
  {spaceNotes}
  spaceFolders={folders}
  {canEdit}
  {ontitle}
  {onerror}
  onopen={(noteId) => onopennote(noteId)}
  {oncreatepage}
>
  {#snippet header()}
    <nav class="crumbs" aria-label="Page path">
      {#each path as name, index (index)}
        <span class="crumb">{name}</span>
        <span class="sep" aria-hidden="true"><Icon name="chevron" /></span>
      {/each}
      <span class="crumb current">{noteDisplayTitle(note.title)}</span>
      {#if showsReadOnlyTag(space)}
        <span class="read-only"><Icon name="lock" /> Read-only</span>
      {/if}
    </nav>
  {/snippet}
  {#snippet leading()}
    {#if canEdit}
      <button type="button" class="icon-btn" aria-label="Change page icon" onclick={onpickicon}>
        <Icon name="note" icon={note.icon} />
      </button>
    {:else}
      <span class="icon-btn" aria-hidden="true"><Icon name="note" icon={note.icon} /></span>
    {/if}
  {/snippet}
</NoteEditor>

<style>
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

  .read-only {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: 4px;
    padding: 2px 8px;
    font-size: 12px;
    font-weight: 500;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 6px;
  }

  .read-only :global(svg) {
    width: 12px;
    height: 12px;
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
</style>

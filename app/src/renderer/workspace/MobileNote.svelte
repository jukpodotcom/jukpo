<!--
  Mobile Page pane: the shared Page editor in its mobile layout, under a back bar with Comments, Version history, and
  find, any Space state notice, and the Page's path.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { NoteAnchor } from "@jukpo/core/wikilinks";
  import type { Bridge, CommentsBridge, FolderSummary, NoteSummary, SpaceSummary } from "../../bridge";
  import type { OpenNotes } from "../open-notes";
  import { showsReadOnlyTag } from "../space-access";
  import { ancestorsOf, noteDisplayTitle } from "../tree";
  import CommentSheet from "./CommentSheet.svelte";
  import Icon from "./Icon.svelte";
  import MobileBar from "./MobileBar.svelte";
  import NoteEditor from "./NoteEditor.svelte";

  let {
    notes,
    bridge,
    commentsBridge,
    accountId,
    space,
    folders,
    spaceNotes,
    note,
    canEdit,
    canComment = false,
    commentsVersion = 0,
    covered = false,
    back,
    notice,
    onpickicon,
    onversions,
    ontitle,
    onerror,
    onopennote,
    oncreatepage,
    pendingAnchor,
    onanchorconsumed,
  }: {
    notes: OpenNotes;
    bridge: Pick<Bridge, "attachments" | "index" | "web" | "onWorkspaceEvent">;
    commentsBridge?: CommentsBridge;
    accountId: string;
    space: SpaceSummary;
    folders: readonly FolderSummary[];
    spaceNotes: readonly NoteSummary[];
    note: NoteSummary;
    canEdit: boolean;
    canComment?: boolean;
    commentsVersion?: number;
    covered?: boolean;
    back: { to: string; onclick: () => void };
    /** Why the Space can't be edited, shown under the bar (D4, M14, N13). */
    notice?: Snippet;
    onpickicon: () => void;
    /** Opens the Page's Version history. */
    onversions: () => void;
    ontitle: (noteId: string, title: string | null) => void;
    onerror: (error: unknown) => void;
    onopennote: (noteId: string, anchor?: NoteAnchor) => void;
    oncreatepage: () => Promise<string | undefined>;
    pendingAnchor?: { anchor: NoteAnchor; seq: number };
    onanchorconsumed?: (seq: number) => void;
  } = $props();

  const path = $derived([
    space.name,
    ...ancestorsOf(folders, note.parentId).flatMap((id) =>
      folders.filter((folder) => folder.id === id).map((folder) => folder.name),
    ),
  ]);

  let editor = $state<NoteEditor>();
  const pageComments = $derived(editor?.comments);
  const openCount = $derived(pageComments?.threads.filter((thread) => thread.status === "open").length ?? 0);
  const sheetOpen = $derived(
    !covered && pageComments !== undefined && (pageComments.panelOpen || pageComments.focus.kind !== "idle"),
  );
</script>

<MobileBar {back}>
  {#if pageComments !== undefined}
    <button
      type="button"
      class="comments-btn"
      aria-label={openCount > 0 ? `Comments (${openCount} open)` : "Comments"}
      aria-expanded={pageComments.panelOpen}
      onclick={() => pageComments.togglePanel()}
    >
      <Icon name="comment" />
      {#if openCount > 0}<span class="badge" aria-hidden="true">{openCount}</span>{/if}
    </button>
  {/if}
  <button type="button" aria-label="Version history" onclick={onversions}>
    <Icon name="history" />
  </button>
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
  {commentsBridge}
  {accountId}
  spaceId={space.id}
  noteId={note.id}
  {spaceNotes}
  spaceFolders={folders}
  {canEdit}
  {canComment}
  {commentsVersion}
  {covered}
  {ontitle}
  {onerror}
  {pendingAnchor}
  {onanchorconsumed}
  onopen={(noteId, _mode, anchor) => onopennote(noteId, anchor)}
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
        <Icon name={note.kind === "base" ? "table" : "note"} icon={note.icon} />
      </button>
    {:else}
      <span class="icon-btn" aria-hidden="true">
        <Icon name={note.kind === "base" ? "table" : "note"} icon={note.icon} />
      </span>
    {/if}
  {/snippet}
</NoteEditor>

{#if sheetOpen && pageComments !== undefined}
  <CommentSheet
    comments={pageComments}
    detached={(threadId) => editor?.isDetached(threadId) ?? false}
    draftDetached={editor?.isDraftDetached() ?? false}
  />
{/if}

<style>
  .comments-btn {
    position: relative;
  }

  .badge {
    position: absolute;
    top: 6px;
    right: 4px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    font-size: 1.05rem;
    font-weight: 600;
    line-height: 16px;
    color: var(--bg);
    background: var(--accent-text);
    border-radius: 999px;
  }
  .crumbs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    margin-bottom: 18px;
    font-size: 1.3rem;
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
    font-size: 1.2rem;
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
    font-size: 2.8rem;
    line-height: 1;
  }
</style>

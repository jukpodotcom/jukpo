<!--
  Lists the Pages whose offline edits the Server refused (N13), each previewable and exportable as Markdown, then drops
  them so the Space reverts to the Server's state, or leaves this device with a lost Space.
-->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { Bridge, RefusedEditReason, RefusedEdits, RefusedNoteEdit, SpaceSummary } from "../../bridge";
  import { bundleRefusedMarkdown, collectRefusedNoteTitles, noteStateToMarkdown } from "../export-markdown";
  import Icon from "./Icon.svelte";
  import SpaceDialog from "./SpaceDialog.svelte";

  let {
    bridge,
    space,
    noteTitles,
    ondrop,
    onclose,
  }: {
    bridge: Pick<Bridge, "spaces" | "files">;
    space: SpaceSummary;
    /** Titles of Pages currently known in the Space, so exported links resolve to titles instead of IDs. */
    noteTitles?: ReadonlyMap<string, string>;
    /** Drops every refused edit, or with `noteId` one erased or reverted Page's kept copy. */
    ondrop: (noteId?: string) => Promise<void>;
    onclose: () => void;
  } = $props();

  const reasonLabels: Record<RefusedEditReason, string> = {
    "read-only": "Read-only",
    "not-a-member": "Removed from space",
    erased: "Page erased",
    reverted: "Reverted",
  };

  let edits = $state.raw<RefusedEdits>();
  let previewing = $state<string>();
  let busy = $state(false);
  let confirming = $state(false);
  let errorMessage = $state<string>();
  let status = $state<string>();
  let cancelConfirmBtn = $state<HTMLButtonElement>();
  let discardBtn = $state<HTMLButtonElement>();

  // Combines known Space titles with the refused Pages' own titles so wikilinks match exported filenames.
  const resolvedTitles = $derived(collectRefusedNoteTitles(edits?.notes ?? [], noteTitles));

  // Each refused Page rendered once as Markdown, for its preview, export, and copy alike.
  const pages = $derived(
    (edits?.notes ?? []).map((edit) => ({ edit, ...noteStateToMarkdown(edit.state, edit.title, resolvedTitles) })),
  );
  type Page = (typeof pages)[number];
  const refusal = $derived(edits?.refusal ?? space.refusal);
  const blocked = $derived(space.held && refusal === "read-only");
  const discardLabels = { "read-only": "Discard & revert", "not-a-member": "Discard & remove space" } as const;
  const discardLabel = $derived(refusal === null ? "Dismiss all" : discardLabels[refusal]);

  onMount(() => void load());

  async function load(): Promise<void> {
    try {
      edits = await bridge.spaces.refusedEdits(space.accountId, space.id);
    } catch (error: unknown) {
      errorMessage = error instanceof Error ? error.message : String(error);
    }
  }

  async function run(task: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    errorMessage = undefined;
    status = undefined;
    try {
      await task();
    } catch (error: unknown) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }

  function exportPage(page: Page): Promise<void> {
    return run(async () => {
      const saved = await bridge.files.saveMarkdown(page.filename, page.markdown);
      if (saved.kind === "saved") status = `Exported “${page.title}”.`;
    });
  }

  function exportAll(notes: readonly RefusedNoteEdit[]): Promise<void> {
    return run(async () => {
      const bundle = bundleRefusedMarkdown(space.name, notes, resolvedTitles);
      const saved = await bridge.files.saveMarkdown(bundle.filename, bundle.markdown);
      if (saved.kind === "saved") status = `Exported ${notes.length} pages.`;
    });
  }

  function copyPage(page: Page): Promise<void> {
    return run(async () => {
      await navigator.clipboard.writeText(page.markdown);
      status = `Copied “${page.title}” as Markdown.`;
    });
  }

  function dismissPage(edit: RefusedNoteEdit): Promise<void> {
    return run(async () => {
      await ondrop(edit.noteId);
      await load();
    });
  }

  function discardAll(): Promise<void> {
    return run(async () => {
      await ondrop();
      onclose();
    });
  }

  function startConfirm(): void {
    confirming = true;
    void tick().then(() => cancelConfirmBtn?.focus());
  }

  function stopConfirm(): void {
    confirming = false;
    void tick().then(() => discardBtn?.focus());
  }

  function cancelConfirm(): boolean {
    if (!confirming) return false;
    stopConfirm();
    return true;
  }
</script>

<SpaceDialog title="Unsaved changes" subtitle={space.name} width={540} {onclose} onescape={cancelConfirm}>
  <p class="lead">
    {#if refusal === "read-only"}
      You became a reader while these edits were offline, so the server didn't save them. Export anything you want to
      keep, then discard them to see the space as it is now.
    {:else if refusal === "not-a-member"}
      You were removed from this space while these edits were offline. Export anything you want to keep before the space
      is removed from this device.
    {:else}
      These pages were erased or replaced on the server while you were offline. Your copies are kept here until you
      dismiss them.
    {/if}
  </p>
  {#if edits?.hasSpaceChanges === true}
    <p class="warning notice">
      Changes to this space's folders, name, or look were refused too, and are discarded with these pages.
    </p>
  {/if}
  {#if errorMessage !== undefined}
    <p class="alert" role="alert">{errorMessage}</p>
  {/if}
  {#if status !== undefined}
    <p class="status" role="status">{status}</p>
  {/if}

  {#if edits !== undefined}
    {#if edits.notes.length === 0}
      <p class="hint">No pages are waiting.</p>
    {/if}
    <ul class="pages" aria-label="Unsaved pages">
      {#each pages as page (page.edit.noteId)}
        {@const edit = page.edit}
        {@const open = previewing === edit.noteId}
        <li class="page">
          <div class="row">
            <span class="page-icon" aria-hidden="true"><Icon name="note" /></span>
            <span class="title">{page.title}</span>
            <span class="reason reason-{edit.reason}">{reasonLabels[edit.reason]}</span>
          </div>
          <div class="row page-actions">
            <button
              type="button"
              class="inline-action"
              aria-expanded={open}
              aria-label="Preview {page.title}"
              onclick={() => (previewing = open ? undefined : edit.noteId)}
            >
              {open ? "Hide preview" : "Preview"}
            </button>
            <button
              type="button"
              class="inline-action"
              aria-label="Export {page.title} as Markdown"
              disabled={busy}
              onclick={() => void exportPage(page)}
            >
              <Icon name="download" /> Export .md
            </button>
            <button
              type="button"
              class="inline-action"
              aria-label="Copy {page.title} as Markdown"
              disabled={busy}
              onclick={() => void copyPage(page)}
            >
              <Icon name="copy" /> Copy
            </button>
            {#if refusal === null && (edit.reason === "erased" || edit.reason === "reverted")}
              <button
                type="button"
                class="inline-action dismiss"
                aria-label="Dismiss {page.title}"
                disabled={busy}
                onclick={() => void dismissPage(edit)}
              >
                Dismiss
              </button>
            {/if}
          </div>
          {#if open}
            <pre class="preview" aria-label="Markdown preview of {page.title}">{page.markdown}</pre>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#snippet footer()}
    {#if edits !== undefined && edits.notes.length > 1}
      {@const notes = edits.notes}
      <button type="button" class="secondary export-all" disabled={busy} onclick={() => void exportAll(notes)}>
        <Icon name="download" /> Export all .md
      </button>
    {/if}
    {#if blocked}
      <span class="blocked">You can discard these once the space's owner is restored.</span>
    {:else if confirming}
      <button type="button" class="quiet" bind:this={cancelConfirmBtn} disabled={busy} onclick={stopConfirm}>
        Cancel
      </button>
      <button type="button" class="danger" disabled={busy} onclick={() => void discardAll()}>
        Confirm {discardLabel.toLowerCase()}
      </button>
    {:else}
      <button type="button" class="quiet" onclick={onclose}>Close</button>
      <button
        type="button"
        class={refusal === null ? "secondary" : "danger"}
        bind:this={discardBtn}
        disabled={busy || edits === undefined}
        onclick={startConfirm}
      >
        {discardLabel}
      </button>
    {/if}
  {/snippet}
</SpaceDialog>

<style>
  p {
    margin: 0;
  }

  .lead {
    color: var(--tx-2);
  }

  .notice {
    margin-top: 0;
  }

  .status {
    font-size: 12px;
    color: var(--moss-text);
  }

  .pages {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .page {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 10px;
    background: var(--bg-3);
    border-radius: 8px;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .page-icon {
    display: grid;
    place-items: center;
    flex: none;
    color: var(--tx-3);
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-weight: 500;
    color: var(--tx);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .reason {
    flex: none;
    padding: 1px 7px;
    font-size: 11px;
    font-weight: 500;
    color: var(--clay-text);
    background: var(--clay-tint);
    border-radius: 5px;
  }

  .reason-erased,
  .reason-reverted {
    color: var(--delft-on-tint);
    background: var(--delft-tint);
  }

  .page-actions {
    gap: 2px;
    margin-left: 20px;
  }

  .page-actions .inline-action {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .page-actions :global(svg) {
    width: 13px;
    height: 13px;
  }

  .dismiss {
    margin-left: auto;
  }

  .preview {
    max-height: 220px;
    margin: 4px 0 2px;
    padding: 10px 12px;
    overflow: auto;
    font-family: var(--mono);
    font-size: 11.5px;
    line-height: 1.5;
    color: var(--tx-2);
    white-space: pre-wrap;
    background: var(--bg-2);
    border-radius: 6px;
  }

  .export-all {
    margin-right: auto;
  }

  .blocked {
    font-size: 12px;
    color: var(--tx-3);
  }
</style>

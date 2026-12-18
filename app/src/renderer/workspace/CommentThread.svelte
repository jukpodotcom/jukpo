<!--
  One comment thread as the popover and the Comments panel show it: the words it is on, or that they are gone, its
  comments oldest first, Resolve or Reopen for those allowed to, and a reply field for those who may comment.
-->
<script lang="ts">
  import type { CommentStatus, CommentThreadSummary } from "../../bridge";
  import { formatEdited } from "../format";
  import CommentComposer from "./CommentComposer.svelte";
  import Icon from "./Icon.svelte";

  let {
    thread,
    detached,
    canComment,
    error,
    draft,
    sending = false,
    autofocus = false,
    ondraft,
    onreply,
    onstatus,
    onclose,
  }: {
    thread: CommentThreadSummary;
    /** True once the words the thread is on are gone from the Page. */
    detached: boolean;
    canComment: boolean;
    /** Why the last action on the thread failed. */
    error: string | undefined;
    /** Unsent reply text owned by the controller. */
    draft: string;
    /** Whether a reply is currently in flight for this thread. */
    sending?: boolean;
    autofocus?: boolean;
    ondraft: (body: string) => void;
    onreply: (body: string) => Promise<boolean>;
    onstatus: (status: CommentStatus) => void;
    /** Shows a close button. */
    onclose?: () => void;
  } = $props();

  const resolved = $derived(thread.status === "resolved");
</script>

<div class="thread">
  <header>
    {#if detached}
      <p class="quote gone"><Icon name="info" /> Referenced text removed</p>
    {:else}
      <p class="quote">{thread.anchor.quote}</p>
    {/if}
    <div class="tools">
      {#if thread.canResolve}
        <button type="button" class="secondary" onclick={() => onstatus(resolved ? "open" : "resolved")}>
          {#if !resolved}<Icon name="check" />{/if}
          {resolved ? "Reopen" : "Resolve"}
        </button>
      {/if}
      {#if onclose !== undefined}
        <button type="button" class="close" aria-label="Close comment" onclick={onclose}>
          <Icon name="close" />
        </button>
      {/if}
    </div>
  </header>

  {#if detached && thread.anchor.quote !== ""}
    <p class="quote was">{thread.anchor.quote}</p>
  {/if}

  <ol class="replies" aria-label="Comments">
    {#each thread.replies as reply (reply.id)}
      <li>
        <div class="byline">
          <span class="author">{reply.author.displayName}</span>
          <span class="when">{formatEdited(reply.createdAt, Date.now())}</span>
          {#if reply.pending}<span class="pending">Pending</span>{/if}
        </div>
        <p class="body">{reply.body}</p>
      </li>
    {/each}
  </ol>

  {#if error !== undefined}<p class="problem" role="alert">{error}</p>{/if}

  {#if canComment}
    {#key thread.id}
      <CommentComposer
        label="Reply"
        action="Reply"
        placeholder="Reply…"
        value={draft}
        {sending}
        {autofocus}
        onchange={ondraft}
        onsend={onreply}
      />
    {/key}
  {/if}
</div>

<style>
  .thread {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }

  header {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }

  .tools {
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
    margin: -2px -4px 0 auto;
  }

  .tools .secondary {
    padding: 3px 9px;
    font-size: 12px;
  }

  .tools :global(svg) {
    width: 13px;
    height: 13px;
  }

  .close {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    color: var(--tx-3);
    background: none;
  }

  .close:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .quote {
    flex: 1;
    min-width: 0;
    margin: 0;
    padding-left: 8px;
    font-size: 12px;
    line-height: 1.45;
    color: var(--tx-3);
    border-left: 2px solid light-dark(#d9930f, #e0a43a);
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .quote.gone {
    display: flex;
    align-items: center;
    gap: 5px;
    font-style: italic;
    color: var(--tx-4);
    border-left-color: var(--bg-5);
  }

  .quote.gone :global(svg) {
    width: 12px;
    height: 12px;
  }

  .quote.was {
    flex: none;
    text-decoration: line-through;
    text-decoration-color: var(--tx-5);
    border-left-color: var(--bg-4);
  }

  .replies {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .byline {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 11.5px;
  }

  .author {
    min-width: 0;
    overflow: hidden;
    font-weight: 600;
    color: var(--tx);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .when {
    color: var(--tx-4);
    white-space: nowrap;
  }

  .pending {
    padding: 0 5px;
    font-size: 10.5px;
    font-weight: 500;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 4px;
  }

  .body {
    margin: 2px 0 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--tx-2);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .problem {
    margin: 0;
  }
</style>

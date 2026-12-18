<!--
  A Page's comment threads beside it, open or resolved by tab. Picking a thread opens it in place, with its comments,
  Resolve or Reopen, and a reply field, and shows its words in the Page; a thread whose words are gone stays readable.
-->
<script lang="ts">
  import type { PageComments } from "../page-comments.svelte";
  import { formatEdited } from "../format";
  import CommentThread from "./CommentThread.svelte";
  import Icon from "./Icon.svelte";

  let {
    comments,
    detached,
  }: {
    comments: PageComments;
    /** Whether a thread's words are gone from the Page. */
    detached: (threadId: string) => boolean;
  } = $props();

  const tabs = [
    { id: "open", label: "Open" },
    { id: "resolved", label: "Resolved" },
  ] as const;

  const counts = $derived({
    open: comments.threads.filter((thread) => thread.status === "open").length,
    resolved: comments.threads.filter((thread) => thread.status === "resolved").length,
  });
  const shown = $derived(comments.threads.filter((thread) => thread.status === comments.tab));
  const activeId = $derived(comments.focus.kind === "thread" ? comments.focus.threadId : undefined);
  let list = $state<HTMLDivElement>();

  // A thread opened from its words in the Page comes into view here too.
  $effect(() => {
    if (activeId !== undefined) list?.querySelector(".thread-card.active")?.scrollIntoView({ block: "nearest" });
  });
</script>

<aside class="comments-panel" aria-label="Comments">
  <header>
    <h2>Comments</h2>
    <button type="button" class="close" aria-label="Close comments" onclick={() => comments.togglePanel()}>
      <Icon name="close" />
    </button>
  </header>

  <div class="tabs" role="tablist" aria-label="Comment threads">
    {#each tabs as tab (tab.id)}
      <button type="button" role="tab" aria-selected={comments.tab === tab.id} onclick={() => comments.setTab(tab.id)}>
        {tab.label} ({counts[tab.id]})
      </button>
    {/each}
  </div>

  <div
    bind:this={list}
    class="list"
    role="tabpanel"
    aria-label={comments.tab === "open" ? "Open threads" : "Resolved threads"}
  >
    {#if shown.length === 0}
      <p class="empty">
        {comments.tab === "open"
          ? "No open comments. Select text in the page to start one."
          : "No resolved comments yet."}
      </p>
    {/if}
    {#each shown as thread (thread.id)}
      {@const gone = detached(thread.id)}
      {@const first = thread.replies[0]}
      <article
        class="thread-card"
        class:active={thread.id === activeId}
        aria-label="Thread by {thread.creator.displayName}"
      >
        {#if thread.id === activeId}
          <CommentThread
            {thread}
            detached={gone}
            canComment={comments.canComment}
            error={comments.actionError}
            onreply={(body) => comments.reply(thread.id, body)}
            onstatus={(status) => void comments.setStatus(thread.id, status)}
            onclose={() => comments.closeFocus()}
          />
        {:else}
          <button type="button" class="summary" onclick={() => comments.openThread(thread.id, "panel")}>
            {#if gone}
              <span class="quote gone">Referenced text removed</span>
            {/if}
            <span class="quote" class:was={gone}>{thread.anchor.quote}</span>
            <span class="byline">
              <span class="author">{thread.creator.displayName}</span>
              <span class="when">{formatEdited(thread.createdAt, Date.now())}</span>
            </span>
            {#if first !== undefined}<span class="body">{first.body}</span>{/if}
            {#if thread.replies.length > 1}
              <span class="count">
                {thread.replies.length - 1}
                {thread.replies.length === 2 ? "reply" : "replies"}
              </span>
            {/if}
          </button>
        {/if}
      </article>
    {/each}
  </div>
</aside>

<style>
  .comments-panel {
    display: flex;
    flex: none;
    flex-direction: column;
    width: 300px;
    min-height: 0;
    background: var(--bg);
    border-left: 1px solid var(--bg-3);
  }

  @container sheet (max-width: 640px) {
    .comments-panel {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      z-index: 5;
      width: min(300px, 100% - 24px);
      box-shadow: var(--dialog-shadow);
    }
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 10px 6px 16px;
  }

  h2 {
    font-size: 13px;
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
    background: var(--bg-2);
  }

  .tabs {
    display: flex;
    gap: 2px;
    padding: 0 12px 8px;
    border-bottom: 1px solid var(--bg-3);
  }

  [role="tab"] {
    padding: 3px 9px;
    font-size: 12px;
    font-weight: 500;
    color: var(--tx-3);
    background: none;
  }

  [role="tab"]:hover {
    color: var(--tx);
    background: var(--bg-2);
  }

  [role="tab"][aria-selected="true"] {
    color: var(--tx);
    background: var(--bg-3);
  }

  .list {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
    overflow-y: auto;
    padding: 10px 12px 16px;
  }

  .empty {
    margin: 24px 8px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--tx-4);
    text-align: center;
  }

  .thread-card {
    flex: none;
    border: 1px solid var(--bg-3);
    border-radius: 8px;
  }

  .thread-card.active {
    padding: 12px;
    background: var(--bg);
    border-color: var(--bg-4);
    box-shadow: var(--shadow);
  }

  .summary {
    display: flex;
    flex-direction: column;
    gap: 5px;
    width: 100%;
    padding: 10px 12px;
    text-align: left;
    color: inherit;
    background: none;
    border-radius: 8px;
  }

  .summary:hover {
    background: var(--bg-2);
  }

  .quote {
    padding-left: 8px;
    font-size: 12px;
    line-height: 1.45;
    color: var(--tx-3);
    border-left: 2px solid light-dark(#d9930f, #e0a43a);
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }

  .quote.gone {
    font-style: italic;
    color: var(--tx-4);
    border-left-color: var(--bg-5);
  }

  .quote.was {
    text-decoration: line-through;
    text-decoration-color: var(--tx-5);
    border-left-color: var(--bg-4);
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

  .body {
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--tx-2);
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
    overflow-wrap: anywhere;
  }

  .count {
    font-size: 11.5px;
    font-weight: 500;
    color: var(--accent-text);
  }
</style>

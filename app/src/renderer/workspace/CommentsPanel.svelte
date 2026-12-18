<!--
  A Page's comment threads beside it, open or resolved by tab. In `margin` mode, open threads line up vertically with
  their highlighted words inside the Page's scroll area without overlapping; in `drawer` mode (or on the Resolved tab),
  they stack as a scrollable list. Picking a thread expands it in place and reveals its words in the Page.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import { layoutMarginComments, type MarginItem } from "../comment-layout";
  import { formatEdited } from "../format";
  import type { PageComments } from "../page-comments.svelte";
  import CommentThread from "./CommentThread.svelte";
  import Icon from "./Icon.svelte";

  let {
    comments,
    detached,
    mode = "drawer",
    anchorOf,
    layoutVersion = 0,
  }: {
    comments: PageComments;
    /** Whether a thread's words are gone from the Page. */
    detached: (threadId: string) => boolean;
    /** `margin` aligns open threads beside their text; `drawer` overlays a narrow pane as a list. */
    mode?: "margin" | "drawer";
    /** Viewport top and doc offset of `threadId`'s highlighted words, or undefined when detached. */
    anchorOf?: (threadId: string) => { top: number; pos: number } | undefined;
    /** Bumped whenever edits or span updates may move highlighted text vertically. */
    layoutVersion?: number;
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
  const aligned = $derived(mode === "margin" && comments.tab === "open" && anchorOf !== undefined);

  let list = $state<HTMLDivElement>();
  let placed = $state.raw<ReadonlyMap<string, number>>(new Map());
  let canvasHeight = $state(0);
  let ready = $state(false);
  let animated = $state(false);
  let frame = 0;

  function sameLayout(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
    if (a.size !== b.size) return false;
    for (const [id, top] of a) {
      if (b.get(id) !== top) return false;
    }
    return true;
  }

  function recompute(): void {
    if (!aligned || list === undefined || anchorOf === undefined) return;
    const listTop = list.getBoundingClientRect().top;
    const heights: Record<string, number> = {};
    for (const node of list.querySelectorAll<HTMLElement>("[data-thread-id]")) {
      const id = node.dataset.threadId;
      if (id !== undefined) heights[id] = node.offsetHeight;
    }
    const items: MarginItem[] = shown.map((thread) => {
      const anchor = anchorOf(thread.id);
      return {
        id: thread.id,
        anchorTop: anchor === undefined ? undefined : anchor.top - listTop,
        anchorPos: anchor?.pos ?? Number.MAX_SAFE_INTEGER,
        height: heights[thread.id] ?? 92,
      };
    });
    const next = layoutMarginComments(items, { activeId, minTop: 0, gap: 10 });
    if (!sameLayout(placed, next.positions)) placed = next.positions;
    if (canvasHeight !== next.totalHeight) canvasHeight = next.totalHeight;
    if (!ready) {
      ready = true;
      requestAnimationFrame(() => {
        animated = true;
      });
    }
  }

  function scheduleRecompute(): void {
    if (!aligned || frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      recompute();
    });
  }

  // Re-measure on the next animation frame whenever threads, active focus, card heights, or editor layout change.
  $effect(() => {
    void aligned;
    void shown;
    void activeId;
    void layoutVersion;
    const container = list;
    if (!aligned || container === undefined) {
      untrack(() => {
        if (frame !== 0) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
        if (placed.size > 0) placed = new Map();
        if (canvasHeight !== 0) canvasHeight = 0;
        if (ready) ready = false;
        if (animated) animated = false;
      });
      return;
    }
    return untrack(() => {
      scheduleRecompute();
      const observer = new ResizeObserver(scheduleRecompute);
      const stage = container.closest(".page-stage");
      if (stage !== null) observer.observe(stage);
      for (const node of container.querySelectorAll<HTMLElement>("[data-thread-id]")) observer.observe(node);
      return () => {
        observer.disconnect();
        if (frame !== 0) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
      };
    });
  });

  // A thread opened from its words in the Page comes into view here too.
  $effect(() => {
    if (activeId !== undefined) list?.querySelector(".thread-card.active")?.scrollIntoView({ block: "nearest" });
  });
</script>

<aside class="comments-panel {mode}" aria-label="Comments">
  <div class="panel-head">
    <header>
      <h2>Comments</h2>
      <button type="button" class="close" aria-label="Close comments" onclick={() => comments.togglePanel()}>
        <Icon name="close" />
      </button>
    </header>

    <div class="tabs" role="tablist" aria-label="Comment threads">
      {#each tabs as tab (tab.id)}
        <button
          type="button"
          role="tab"
          aria-selected={comments.tab === tab.id}
          onclick={() => comments.setTab(tab.id)}
        >
          {tab.label} ({counts[tab.id]})
        </button>
      {/each}
    </div>
  </div>

  <div
    bind:this={list}
    class="list"
    class:aligned={aligned && shown.length > 0}
    class:pending={aligned && shown.length > 0 && !ready}
    class:animated={aligned && animated}
    style:min-height={aligned && shown.length > 0 ? `${canvasHeight}px` : undefined}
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
      {@const top = aligned ? placed.get(thread.id) : undefined}
      <article
        class="thread-card"
        class:active={thread.id === activeId}
        data-thread-id={thread.id}
        style:top={top === undefined ? undefined : `${top}px`}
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
    min-height: 0;
    background: var(--bg);
  }

  .comments-panel.drawer {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 5;
    width: min(300px, 100% - 24px);
    border-left: 1px solid var(--bg-3);
    box-shadow: var(--dialog-shadow);
  }

  .comments-panel.margin {
    width: 280px;
    align-self: stretch;
  }

  .comments-panel.margin .panel-head {
    position: sticky;
    top: 0;
    z-index: 2;
    margin: -16px 0 10px;
    padding-top: 12px;
    background: var(--bg);
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 10px 6px 16px;
  }

  .comments-panel.margin header {
    padding: 0 0 6px 2px;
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

  .comments-panel.margin .tabs {
    padding: 0 0 8px;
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

  .comments-panel.margin .list {
    flex: none;
    overflow: visible;
    padding: 0 0 24px;
  }

  .comments-panel.margin .list.aligned {
    position: relative;
    display: block;
  }

  .comments-panel.margin .list.pending {
    visibility: hidden;
  }

  .comments-panel.margin .list.aligned .thread-card {
    position: absolute;
    right: 0;
    left: 0;
  }

  .comments-panel.margin .list.aligned.animated .thread-card {
    transition: top 140ms ease;
  }

  @media (prefers-reduced-motion: reduce) {
    .comments-panel.margin .list.aligned.animated .thread-card {
      transition: none;
    }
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
    background: var(--bg);
    border: 1px solid var(--bg-3);
    border-radius: 8px;
  }

  .thread-card.active {
    padding: 12px;
    background: var(--bg);
    border-color: light-dark(rgb(198 159 42 / 0.55), rgb(223 193 104 / 0.45));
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

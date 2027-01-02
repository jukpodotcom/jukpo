<!--
  A Page's comment threads beside it, open or resolved by tab. In `margin` mode, open threads line up vertically with
  their highlighted words inside the Page's scroll area without overlapping; in `drawer` mode (or on the Resolved tab),
  they stack as a scrollable list. Picking a thread expands it in place and reveals its words in the Page.
-->
<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { layoutMarginComments, type MarginItem } from "../comment-layout";
  import { initialOf } from "../../bridge";
  import { formatEdited } from "../format";
  import type { CommentFocus, PageComments } from "../page-comments.svelte";
  import CommentThread from "./CommentThread.svelte";
  import Icon from "./Icon.svelte";

  let {
    comments,
    detached,
    mode = "drawer",
    anchorOf,
    layoutVersion = 0,
    pageElement,
    scrollContainer,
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
    /** The Page element beside the margin, observed for layout shifts (title wrap, properties, images). */
    pageElement?: HTMLElement;
    /** The scrollable surface shared with the Page in margin mode. */
    scrollContainer?: HTMLElement;
  } = $props();

  // Names a card by its words for assistive technology, which cannot see the highlight beside it.
  const shortQuote = (quote: string): string => (quote.length > 60 ? `${quote.slice(0, 59)}…` : quote);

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

  let panelHead = $state<HTMLDivElement>();
  let list = $state<HTMLDivElement>();
  let placed = $state.raw<ReadonlyMap<string, number>>(new Map());
  let canvasHeight = $state(0);
  let animated = $state(false);
  let revealedFocus: CommentFocus | undefined;
  let frame = 0;

  function sameLayout(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
    if (a.size !== b.size) return false;
    for (const [id, top] of a) {
      if (b.get(id) !== top) return false;
    }
    return true;
  }

  function revealMarginCard(cardTop: number, cardHeight: number): void {
    const surface = scrollContainer;
    if (list === undefined || surface === undefined) return;
    const surfaceRect = surface.getBoundingClientRect();
    const headBottom = panelHead?.getBoundingClientRect().bottom ?? surfaceRect.top;
    const visibleTop = Math.max(surfaceRect.top, headBottom) + 8;
    const visibleBottom = surfaceRect.bottom - 12;
    const top = list.getBoundingClientRect().top + cardTop;
    const bottom = top + cardHeight;
    if (top < visibleTop) {
      surface.scrollTop += top - visibleTop;
    } else if (bottom > visibleBottom) {
      const needed = bottom - visibleBottom;
      const room = Math.max(0, top - visibleTop);
      surface.scrollTop += Math.min(needed, room);
    }
  }

  function openCard(threadId: string): void {
    comments.openThread(threadId, "panel");
    void tick().then(() => {
      if (comments.focus.kind !== "thread" || comments.focus.threadId !== threadId) return;
      const cardSelector = `[data-thread-id="${CSS.escape(threadId)}"]`;
      list?.querySelector<HTMLElement>(`${cardSelector} button, ${cardSelector} textarea`)?.focus({
        preventScroll: true,
      });
    });
  }

  function closeCard(threadId: string): void {
    comments.closeFocus();
    void tick().then(() => {
      list
        ?.querySelector<HTMLElement>(`[data-thread-id="${CSS.escape(threadId)}"] .summary`)
        ?.focus({ preventScroll: true });
    });
  }

  const nothingFocused = (): boolean => document.activeElement === null || document.activeElement === document.body;

  // A card can leave the list with focus inside it (resolved, reopened, or gone on another Device), so focus that would
  // otherwise drop to the page lands on the current tab instead.
  let listHadFocus = false;
  $effect.pre(() => {
    void shown;
    void activeId;
    listHadFocus = list?.contains(document.activeElement) ?? false;
  });
  $effect(() => {
    void shown;
    void activeId;
    if (!listHadFocus || !nothingFocused()) return;
    listHadFocus = false;
    panelHead?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  });

  // Switching between drawer and margin remounts the panel, so once the other layout's panel is gone and the margin has
  // placed (and so shown) the expanded card, that card takes back the focus it lost.
  let refocusCard = false;

  function refocus(): void {
    if (!refocusCard || activeId === undefined || (aligned && !placed.has(activeId))) return;
    refocusCard = false;
    const card = list?.querySelector(`[data-thread-id="${CSS.escape(activeId)}"]`);
    const target = card?.querySelector("textarea") ?? card?.querySelector("button");
    target?.focus({ preventScroll: true });
  }

  onMount(() => {
    void tick().then(() => {
      refocusCard = activeId !== undefined && nothingFocused();
      refocus();
    });
  });

  $effect(() => {
    void placed;
    untrack(refocus);
  });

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
    if (!animated && next.positions.size > 0) {
      requestAnimationFrame(() => {
        if (aligned) animated = true;
      });
    }
    const focus = comments.focus;
    if (focus.kind === "thread" && focus.via === "highlight" && focus !== revealedFocus) {
      const cardTop = next.positions.get(focus.threadId);
      if (cardTop !== undefined) {
        revealedFocus = focus;
        const cardHeight = heights[focus.threadId] ?? 92;
        void tick().then(() => {
          if (comments.focus === focus && aligned) revealMarginCard(cardTop, cardHeight);
        });
      }
    }
  }

  function scheduleRecompute(): void {
    if (!aligned || frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      recompute();
    });
  }

  // Re-measure on the next animation frame whenever threads, active focus, card heights, or Page layout change.
  $effect(() => {
    void aligned;
    void shown;
    void activeId;
    void layoutVersion;
    const container = list;
    const observedPage = pageElement;
    if (!aligned || container === undefined) {
      untrack(() => {
        if (frame !== 0) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
        if (placed.size > 0) placed = new Map();
        if (canvasHeight !== 0) canvasHeight = 0;
        if (animated) animated = false;
      });
      return;
    }
    return untrack(() => {
      scheduleRecompute();
      const observer = new ResizeObserver(scheduleRecompute);
      if (observedPage !== undefined) observer.observe(observedPage);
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

  // In drawer mode, bring a thread opened from its words into view inside the drawer's own scroll list.
  $effect(() => {
    const focus = comments.focus;
    if (mode !== "drawer" || focus.kind !== "thread" || focus === revealedFocus) return;
    untrack(() => {
      revealedFocus = focus;
      list?.querySelector(".thread-card.active")?.scrollIntoView({ block: "nearest" });
    });
  });
</script>

<aside class="comments-panel {mode}" aria-label="Comments">
  <div class="panel-head" bind:this={panelHead}>
    <header>
      <h2>Comments <span class="total">{comments.threads.length}</span></h2>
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
        class:unplaced={aligned && top === undefined}
        data-thread-id={thread.id}
        style:top={top === undefined ? undefined : `${top}px`}
        aria-label="Thread on “{shortQuote(thread.anchor.quote)}” by {thread.creator.displayName}"
      >
        {#if thread.id === activeId}
          <CommentThread
            {thread}
            quote={mode === "drawer" ? thread.anchor.quote : undefined}
            detached={gone}
            canComment={comments.canComment}
            error={comments.actionError}
            draft={comments.draftOf(thread.id)}
            sending={comments.isReplying(thread.id)}
            ondraft={(body) => comments.setDraft(thread.id, body)}
            onreply={(body) => comments.reply(thread.id, body)}
            onstatus={(status) => void comments.setStatus(thread.id, status)}
            onedit={(commentId, body) => comments.editComment(thread.id, commentId, body)}
            ondelete={(commentId) => void comments.deleteComment(thread.id, commentId)}
            onclose={() => closeCard(thread.id)}
          />
        {:else}
          <button
            type="button"
            class="summary"
            class:resolved={thread.status === "resolved"}
            onclick={() => openCard(thread.id)}
          >
            {#if gone}
              <span class="gone"><Icon name="info" /> Referenced text removed</span>
            {:else if mode === "drawer"}
              <span class="quote">
                <span class="bar" aria-hidden="true"></span><span class="quote-text">“{thread.anchor.quote}”</span>
              </span>
            {/if}
            <span class="head">
              <span class="avatar" aria-hidden="true">{initialOf(thread.creator.displayName, "?")}</span>
              <span class="who">
                <span class="author">{thread.creator.displayName}</span>
                <span class="when">{formatEdited(thread.createdAt, Date.now())}</span>
              </span>
            </span>
            {#if first !== undefined}<span class="body">{first.body}</span>{/if}
            {#if thread.replies.length > 1}
              <span class="count">
                <Icon name="comment" />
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
    width: min(360px, 100% - 24px);
    border-left: 1px solid var(--bg-3);
    box-shadow: var(--dialog-shadow);
  }

  .comments-panel.margin {
    width: 300px;
    align-self: stretch;
  }

  /* Cards scroll beneath the head, so a hairline marks where they slip under. */
  .panel-head {
    border-bottom: 1px solid var(--bg-3);
  }

  /* The head reaches up into the Page surface's 16px padding, and sticks from the same offset so it never covers the
     first card. */
  .comments-panel.margin .panel-head {
    position: sticky;
    top: -16px;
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
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 1.3rem;
    font-weight: 600;
  }

  .total {
    padding: 1px 6px;
    font-size: 1.1rem;
    font-weight: 500;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 6px;
  }

  .close {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .close:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .tabs {
    display: flex;
    gap: 2px;
    margin: 0 12px 10px;
    padding: 2px;
    background: var(--bg-3);
    border-radius: 8px;
  }

  .comments-panel.margin .tabs {
    margin: 0 0 10px;
  }

  [role="tab"] {
    flex: 1;
    padding: 4px 8px;
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  [role="tab"]:hover {
    color: var(--tx);
  }

  [role="tab"][aria-selected="true"] {
    color: var(--tx);
    background: var(--bg-2);
    box-shadow: var(--shadow);
  }

  .list {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 12px;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 12px 16px;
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

  .comments-panel.margin .list.aligned .thread-card {
    position: absolute;
    right: 0;
    left: 0;
  }

  .comments-panel.margin .list.aligned.animated .thread-card {
    transition: top 140ms ease;
  }

  .comments-panel.margin .list.aligned .thread-card.unplaced {
    visibility: hidden;
    transition: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .comments-panel.margin .list.aligned.animated .thread-card {
      transition: none;
    }
  }

  .empty {
    margin: 24px 8px;
    font-size: 1.2rem;
    line-height: 1.5;
    color: var(--tx-4);
    text-align: center;
  }

  .thread-card {
    flex: none;
    border-radius: 14px;
  }

  .summary {
    display: flex;
    flex-direction: column;
    gap: 4px;
    width: 100%;
    padding: 12px;
    text-align: left;
    color: inherit;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 14px;
    transition: border-color 120ms ease;
  }

  .summary:hover {
    border-color: var(--bg-5);
  }

  .summary.resolved {
    opacity: 0.85;
  }

  .gone,
  .quote {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin-bottom: 6px;
    font-size: 1.15rem;
    font-style: italic;
    color: var(--tx-3);
  }

  .gone {
    color: var(--tx-4);
  }

  .gone :global(svg) {
    width: 13px;
    height: 13px;
  }

  .bar {
    flex: none;
    width: 4px;
    height: 14px;
    background: var(--accent);
    border-radius: 999px;
  }

  .resolved .bar {
    background: color-mix(in srgb, var(--moss-text) 50%, transparent);
  }

  .quote-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .avatar {
    display: grid;
    flex: none;
    place-items: center;
    width: 22px;
    height: 22px;
    font-size: 1.1rem;
    font-weight: 600;
    color: var(--tx);
    background: var(--bg-4);
    border-radius: 50%;
  }

  .who {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
  }

  .author {
    min-width: 0;
    overflow: hidden;
    font-size: 1.25rem;
    font-weight: 600;
    color: var(--tx);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .when {
    flex: none;
    font-size: 1.15rem;
    color: var(--tx-3);
    white-space: nowrap;
  }

  .body,
  .count {
    margin-left: 30px;
  }

  .body {
    font-size: 1.3rem;
    line-height: 1.5;
    color: var(--tx);
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
    overflow-wrap: anywhere;
  }

  .count {
    display: flex;
    align-items: center;
    gap: 5px;
    margin-top: 6px;
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--tx-3);
  }

  .count :global(svg) {
    width: 13px;
    height: 13px;
  }
</style>

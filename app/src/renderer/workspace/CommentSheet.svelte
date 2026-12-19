<!--
  Mobile bottom sheet for a Page's inline comments: writing a new comment on a selection, reading and replying to one
  thread, or browsing Open and Resolved threads on the Page. Respects the soft-keyboard inset and safe areas, keeps
  unsent compose drafts safe from accidental backdrop taps, and reuses the shared CommentThread and CommentComposer.
-->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import { initialOf } from "../../bridge";
  import { rememberOpener, returnFocus, scheduleFocusReturn } from "../focus-return";
  import { formatEdited } from "../format";
  import type { PageComments } from "../page-comments.svelte";
  import CommentComposer from "./CommentComposer.svelte";
  import CommentThread from "./CommentThread.svelte";
  import Icon from "./Icon.svelte";

  let {
    comments,
    detached,
    draftDetached = false,
  }: {
    comments: PageComments;
    /** Whether a thread's words are gone from the Page. */
    detached: (threadId: string) => boolean;
    /** Whether the words a new comment is being written on were removed while composing. */
    draftDetached?: boolean;
  } = $props();

  const tabs = [
    { id: "open", label: "Open" },
    { id: "resolved", label: "Resolved" },
  ] as const;

  const focus = $derived(comments.focus);
  const activeThread = $derived(
    focus.kind === "thread" ? comments.threads.find((each) => each.id === focus.threadId) : undefined,
  );
  const counts = $derived({
    open: comments.threads.filter((thread) => thread.status === "open").length,
    resolved: comments.threads.filter((thread) => thread.status === "resolved").length,
  });
  const shown = $derived(comments.threads.filter((thread) => thread.status === comments.tab));

  const sheetLabel = $derived(
    focus.kind === "composing" ? "New comment" : activeThread !== undefined ? "Comment thread" : "Comments",
  );
  const hasUnsentCompose = $derived(
    focus.kind === "composing" && (comments.composeDraft.trim().length > 0 || comments.creating),
  );

  const previous = document.activeElement;
  let sheet = $state<HTMLElement>();

  // Remember the opener on mount and return focus to it when the sheet closes.
  onMount(() => {
    if (sheet !== undefined) rememberOpener(sheet, previous);
    return () => {
      returnFocus(previous);
      void tick().then(() => scheduleFocusReturn(previous));
    };
  });

  // Put focus inside the sheet on open or when a live update removes the focused control without a replacement.
  $effect(() => {
    void sheetLabel;
    void activeThread?.status;
    void comments.threads;
    void tick().then(() => {
      if (sheet === undefined || sheet.contains(document.activeElement)) return;
      const active = document.activeElement;
      if (active instanceof Element && active.closest('[role="dialog"]') !== null) return;
      sheet.focus({ preventScroll: true });
    });
  });

  function onTabKeydown(event: KeyboardEvent, index: number): void {
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % tabs.length
        : event.key === "ArrowLeft"
          ? (index - 1 + tabs.length) % tabs.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? tabs.length - 1
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    const target = tabs[next];
    if (target === undefined) return;
    comments.setTab(target.id);
    sheet?.querySelector<HTMLElement>(`#comments-tab-${target.id}`)?.focus();
  }

  function dismissAll(): void {
    if (comments.creating && comments.focus.kind === "composing") return;
    if (comments.focus.kind !== "idle") comments.closeFocus();
    if (comments.panelOpen) comments.togglePanel();
  }

  function dismissBackdrop(): void {
    if (hasUnsentCompose) return;
    dismissAll();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    const topDialog = target?.closest("[role='dialog']");
    if (topDialog !== null && topDialog !== undefined && topDialog !== sheet) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (activeThread !== undefined && comments.panelOpen) comments.closeFocus();
      else if (!hasUnsentCompose) dismissAll();
      return;
    }
    if (event.key !== "Tab" || sheet === undefined) return;
    const focusables = [
      ...sheet.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), textarea:not([disabled])"),
    ];
    const first = focusables.at(0);
    const last = focusables.at(-1);
    if (first === undefined || last === undefined) {
      event.preventDefault();
      sheet.focus({ preventScroll: true });
      return;
    }
    const active = document.activeElement;
    const atEdge = event.shiftKey ? active === first || active === sheet : active === last;
    if (atEdge || !sheet.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={dismissBackdrop}>
  <div
    bind:this={sheet}
    class="sheet"
    role="dialog"
    aria-modal="true"
    aria-label={sheetLabel}
    tabindex="-1"
    onclick={(event) => event.stopPropagation()}
  >
    <header class="head">
      {#if activeThread !== undefined && comments.panelOpen}
        <button type="button" class="back" aria-label="Back to comments" onclick={() => comments.closeFocus()}>
          <span class="chevron"><Icon name="chevron" /></span>
          <span>Comments</span>
        </button>
      {:else}
        <h2>{sheetLabel}</h2>
      {/if}
      <button
        type="button"
        class="close"
        aria-label={sheetLabel === "Comments" ? "Close comments" : "Close"}
        disabled={comments.creating && focus.kind === "composing"}
        onclick={dismissAll}
      >
        <Icon name="close" />
      </button>
    </header>

    {#if focus.kind === "composing"}
      <div class="body compose">
        {#if draftDetached}
          <p class="gone"><Icon name="info" /> Referenced text removed</p>
        {/if}
        <p class="quote" class:was={draftDetached}>
          <span class="bar" aria-hidden="true"></span><span class="quote-text">“{focus.anchor.quote}”</span>
        </p>
        {#if comments.actionError !== undefined}<p class="problem" role="alert">{comments.actionError}</p>{/if}
        {#key focus.anchor}
          <CommentComposer
            mobile
            guardEscape
            label="Comment"
            action="Comment"
            placeholder="Add a comment…"
            value={comments.composeDraft}
            sending={comments.creating}
            onchange={(body) => comments.setComposeDraft(body)}
            onsend={(body) => void comments.create(body)}
            oncancel={dismissAll}
          />
        {/key}
      </div>
    {:else if activeThread !== undefined}
      <div class="body thread-view">
        <CommentThread
          mobile
          thread={activeThread}
          quote={activeThread.anchor.quote}
          detached={detached(activeThread.id)}
          canComment={comments.canComment}
          error={comments.actionError}
          draft={comments.draftOf(activeThread.id)}
          sending={comments.isReplying(activeThread.id)}
          ondraft={(body) => comments.setDraft(activeThread.id, body)}
          onreply={(body) => comments.reply(activeThread.id, body)}
          onstatus={(status) => void comments.setStatus(activeThread.id, status)}
          onedit={(commentId, body) => comments.editComment(activeThread.id, commentId, body)}
          ondelete={(commentId) => void comments.deleteComment(activeThread.id, commentId)}
        />
      </div>
    {:else}
      <div class="tabs" role="tablist" aria-label="Comment threads">
        {#each tabs as tab, index (tab.id)}
          <button
            id="comments-tab-{tab.id}"
            type="button"
            role="tab"
            aria-selected={comments.tab === tab.id}
            aria-controls="comments-tabpanel"
            tabindex={comments.tab === tab.id ? 0 : -1}
            onclick={() => comments.setTab(tab.id)}
            onkeydown={(event) => onTabKeydown(event, index)}
          >
            {tab.label} ({counts[tab.id]})
          </button>
        {/each}
      </div>

      <div
        id="comments-tabpanel"
        class="body list"
        role="tabpanel"
        aria-labelledby="comments-tab-{comments.tab}"
        aria-label={comments.tab === "open" ? "Open threads" : "Resolved threads"}
      >
        {#if shown.length === 0}
          <p class="empty">
            {comments.tab === "open"
              ? "No open comments. Select text in the Page to start one."
              : "No resolved comments yet."}
          </p>
        {/if}
        {#each shown as thread (thread.id)}
          {@const gone = detached(thread.id)}
          {@const first = thread.replies[0]}
          <article class="thread-card" aria-label="Thread by {thread.creator.displayName}">
            <button type="button" class="summary" onclick={() => comments.openThread(thread.id, "panel")}>
              {#if gone}
                <span class="gone"><Icon name="info" /> Referenced text removed</span>
              {:else}
                <span class="quote">
                  <span class="bar" aria-hidden="true"></span>
                  <span class="quote-text">“{thread.anchor.quote}”</span>
                </span>
              {/if}
              <span class="byline">
                <span class="avatar" aria-hidden="true">{initialOf(thread.creator.displayName, "?")}</span>
                <span class="author">{thread.creator.displayName}</span>
                <span class="when">{formatEdited(thread.createdAt, Date.now())}</span>
              </span>
              {#if first !== undefined}<span class="preview">{first.body}</span>{/if}
              {#if thread.replies.length > 1}
                <span class="count">
                  {thread.replies.length - 1}
                  {thread.replies.length === 2 ? "reply" : "replies"}
                </span>
              {/if}
            </button>
          </article>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: flex-end;
    background: var(--modal-backdrop);
    backdrop-filter: blur(6px);
  }

  .sheet {
    display: flex;
    flex-direction: column;
    width: 100%;
    max-height: min(85dvh, calc(100dvh - var(--keyboard-inset, 0px) - max(12px, env(safe-area-inset-top))));
    margin-bottom: var(--keyboard-inset, 0px);
    padding-bottom: max(12px, calc(env(safe-area-inset-bottom) - var(--keyboard-inset, 0px)));
    overflow: hidden;
    color: var(--tx);
    background: var(--bg);
    border-radius: 16px 16px 0 0;
    box-shadow: var(--dialog-shadow);
  }

  .sheet:focus {
    outline: none;
  }

  .head {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 48px;
    padding: 4px max(8px, env(safe-area-inset-right)) 4px max(16px, env(safe-area-inset-left));
    border-bottom: 1px solid var(--bg-3);
  }

  h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .back {
    display: flex;
    align-items: center;
    gap: 2px;
    min-height: 44px;
    margin-left: -10px;
    padding: 0 10px 0 4px;
    font-size: 15px;
    font-weight: 500;
    color: var(--accent-text);
    background: transparent;
  }

  .back:active {
    background: var(--bg-2);
  }

  .chevron {
    display: grid;
    transform: rotate(180deg);
  }

  .chevron :global(svg) {
    width: 20px;
    height: 20px;
  }

  .close {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
    border-radius: 10px;
    -webkit-tap-highlight-color: transparent;
  }

  .close:active:not(:disabled) {
    color: var(--tx);
    background: var(--bg-2);
  }

  .close :global(svg) {
    width: 18px;
    height: 18px;
  }

  .tabs {
    display: flex;
    flex: none;
    gap: 6px;
    padding: 8px max(16px, env(safe-area-inset-right)) 8px max(16px, env(safe-area-inset-left));
    border-bottom: 1px solid var(--bg-3);
  }

  [role="tab"] {
    min-height: 36px;
    padding: 0 12px;
    font-size: 13px;
    font-weight: 500;
    color: var(--tx-3);
    background: none;
    border-radius: 8px;
    -webkit-tap-highlight-color: transparent;
  }

  [role="tab"][aria-selected="true"] {
    color: var(--tx);
    background: var(--bg-3);
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    padding: 12px max(16px, env(safe-area-inset-right)) 4px max(16px, env(safe-area-inset-left));
  }

  .compose {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .empty {
    margin: 28px 8px;
    font-size: 14px;
    line-height: 1.5;
    color: var(--tx-4);
    text-align: center;
  }

  .thread-card {
    flex: none;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 12px;
  }

  .summary {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
    padding: 12px 14px;
    text-align: left;
    color: inherit;
    background: none;
    border-radius: 12px;
    -webkit-tap-highlight-color: transparent;
  }

  .summary:active {
    background: var(--bg-3);
  }

  .quote {
    display: flex;
    align-items: stretch;
    gap: 8px;
    margin: 0;
    font-size: 13px;
    line-height: 1.45;
    color: var(--tx-3);
  }

  .quote.was {
    text-decoration: line-through;
    text-decoration-color: var(--tx-5);
  }

  .bar {
    flex: none;
    width: 2px;
    background: light-dark(#d9930f, #e0a43a);
    border-radius: 1px;
  }

  .quote-text {
    min-width: 0;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }

  .gone {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: 12.5px;
    font-style: italic;
    color: var(--tx-4);
  }

  .gone :global(svg) {
    width: 13px;
    height: 13px;
    flex: none;
  }

  .byline {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 12.5px;
  }

  .avatar {
    display: grid;
    flex: none;
    place-items: center;
    width: 20px;
    height: 20px;
    font-size: 10.5px;
    font-weight: 600;
    color: var(--tx-2);
    background: var(--bg-3);
    border-radius: 50%;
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

  .preview {
    font-size: 14px;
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
    font-size: 12.5px;
    font-weight: 500;
    color: var(--accent-text);
  }

  .problem {
    margin: 0;
  }
</style>

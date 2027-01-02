<!--
  Floating card beside a Page's commented words: the new comment being written on a selection, or the thread a click
  on a highlight opened. It follows the words as the Page scrolls or changes, stays inside the window, hides while
  a thread's words are out of view or gone, keeps a draft visible if a remote edit deletes its words, and closes on
  Escape or a click elsewhere unless that would lose a written comment.
-->
<script lang="ts">
  import { autoUpdate, computePosition, flip, hide, offset, shift } from "@floating-ui/dom";
  import { posToDOMRect, type Editor } from "@tiptap/core";
  import { commentDraftIn, resolvedCommentsIn, type Span } from "../editor/comments";
  import type { PageComments } from "../page-comments.svelte";
  import CommentComposer from "./CommentComposer.svelte";
  import CommentThread from "./CommentThread.svelte";
  import Icon from "./Icon.svelte";

  let { editor, comments }: { editor: Editor; comments: PageComments } = $props();

  let card = $state<HTMLDivElement>();
  let outOfView = $state(false);
  let draftDetached = $state(false);
  let lastAnchorRect: DOMRect | undefined;

  const focus = $derived(comments.focus);
  const thread = $derived(
    focus.kind === "thread" ? comments.threads.find((each) => each.id === focus.threadId) : undefined,
  );

  // Read afresh on every placement, since the words move as the Page changes.
  function span(): Span | undefined {
    const current = comments.focus;
    if (current.kind === "composing") return commentDraftIn(editor.state);
    if (current.kind === "thread") return resolvedCommentsIn(editor.state).get(current.threadId);
    return undefined;
  }

  $effect(() => {
    const floating = card;
    const view = editor.view;
    if (floating === undefined) return;
    const words = {
      getBoundingClientRect: () => {
        const at = span();
        if (at !== undefined) {
          lastAnchorRect = posToDOMRect(view, at.from, at.to);
          return lastAnchorRect;
        }
        return lastAnchorRect ?? view.dom.getBoundingClientRect();
      },
      contextElement: view.dom,
    };
    const place = (): void => {
      if (editor.isDestroyed) return;
      const composing = comments.focus.kind === "composing";
      const shown = span() !== undefined;
      draftDetached = composing && !shown;
      void computePosition(words, floating, {
        placement: "bottom-start",
        strategy: "fixed",
        middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 }), hide()],
      }).then(({ x, y, middlewareData }) => {
        floating.style.left = `${x}px`;
        floating.style.top = `${y}px`;
        outOfView = !composing && (!shown || (middlewareData.hide?.referenceHidden ?? false));
      });
    };
    const stop = autoUpdate(words, floating, place);
    editor.on("transaction", place);
    return () => {
      stop();
      editor.off("transaction", place);
    };
  });

  function close(): void {
    if (comments.creating && comments.focus.kind === "composing") return;
    comments.closeFocus();
    if (editor.isEditable && !editor.isDestroyed) editor.view.focus();
  }

  // A click elsewhere closes the card, unless it would throw away a comment being written.
  function pointerdown(event: PointerEvent): void {
    if (!(event.target instanceof Node) || card === undefined || card.contains(event.target)) return;
    if (comments.focus.kind === "composing" && (comments.composeDraft.trim().length > 0 || comments.creating)) return;
    comments.closeFocus();
  }

  // Escape is the card's when pressed in the card, in its own Page, or with nothing focused, unless something above it,
  // such as a dialog, already took it; written words are dismissed only from the card itself.
  function keydown(event: KeyboardEvent): void {
    if (event.key !== "Escape" || event.defaultPrevented || card === undefined) return;
    const target = event.target instanceof Node ? event.target : document.body;
    const inCard = card.contains(target);
    if (!inCard && target !== document.body && !editor.view.dom.contains(target)) return;
    if (!inCard && comments.focus.kind === "composing" && comments.composeDraft.trim().length > 0) return;
    const dialog = target instanceof Element ? target.closest("dialog, [role='dialog']") : null;
    if (dialog !== null && dialog !== card) return;
    event.preventDefault();
    close();
  }
</script>

<svelte:document onpointerdowncapture={pointerdown} />
<svelte:window onkeydown={keydown} />

<div
  bind:this={card}
  class="popover"
  class:out-of-view={outOfView}
  role="dialog"
  aria-label={focus.kind === "composing" ? "New comment" : "Comment thread"}
>
  {#if focus.kind === "composing"}
    <div class="compose">
      <div class="compose-head">
        <span class="title">New comment</span>
        <button type="button" class="close" aria-label="Close comment" onclick={close}>
          <Icon name="close" />
        </button>
      </div>
      {#if draftDetached}
        <p class="gone"><Icon name="info" /> Referenced text removed</p>
      {/if}
      {#if comments.actionError !== undefined}<p class="problem" role="alert">{comments.actionError}</p>{/if}
      {#key focus.anchor}
        <CommentComposer
          label="Comment"
          action="Comment"
          placeholder="Add a comment…"
          value={comments.composeDraft}
          sending={comments.creating}
          onchange={(body) => comments.setComposeDraft(body)}
          onsend={(body) => comments.create(body)}
          oncancel={close}
        />
      {/key}
    </div>
  {:else if thread !== undefined}
    {#key thread.id}
      <CommentThread
        {thread}
        detached={false}
        canComment={comments.canComment}
        error={comments.actionError}
        draft={comments.draftOf(thread.id)}
        sending={comments.isReplying(thread.id)}
        ondraft={(body) => comments.setDraft(thread.id, body)}
        onreply={(body) => comments.reply(thread.id, body)}
        onstatus={(status) => void comments.setStatus(thread.id, status)}
        onedit={(commentId, body) => comments.editComment(thread.id, commentId, body)}
        ondelete={(commentId) => void comments.deleteComment(thread.id, commentId)}
        onclose={close}
      />
    {/key}
  {/if}
</div>

<style>
  .popover {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 40;
    width: min(340px, calc(100vw - 16px));
    max-height: min(480px, calc(100vh - 16px));
    overflow-y: auto;
    border-radius: 14px;
    box-shadow: var(--dialog-shadow);
  }

  .popover.out-of-view {
    visibility: hidden;
  }

  .compose {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 14px;
  }

  .compose-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .title {
    font-size: 1.3rem;
    font-weight: 600;
    color: var(--tx);
  }

  .close {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    margin: -4px -4px -4px 0;
    padding: 0;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .close:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .close :global(svg) {
    width: 14px;
    height: 14px;
  }

  .gone {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: 1.2rem;
    font-style: italic;
    color: var(--tx-4);
  }

  .gone :global(svg) {
    width: 13px;
    height: 13px;
  }

  .problem {
    margin: 0;
  }
</style>

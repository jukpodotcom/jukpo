<!--
  Floating card beside a Page's commented words: the new comment being written on a selection, or the thread a click
  on a highlight opened. It follows the words as the Page scrolls or changes, stays inside the window, hides while
  they are out of view or gone, and closes on Escape or a click elsewhere, unless that would lose a written comment.
-->
<script lang="ts">
  import { autoUpdate, computePosition, flip, hide, offset, shift } from "@floating-ui/dom";
  import { posToDOMRect, type Editor } from "@tiptap/core";
  import { commentDraftIn, resolvedCommentsIn, type Span } from "../editor/comments";
  import type { PageComments } from "../page-comments.svelte";
  import CommentComposer from "./CommentComposer.svelte";
  import CommentThread from "./CommentThread.svelte";

  let { editor, comments }: { editor: Editor; comments: PageComments } = $props();

  let card = $state<HTMLDivElement>();
  let composer = $state<CommentComposer>();
  let outOfView = $state(false);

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
        return at === undefined ? new DOMRect() : posToDOMRect(view, at.from, at.to);
      },
      contextElement: view.dom,
    };
    const place = (): void => {
      if (editor.isDestroyed) return;
      const shown = span() !== undefined;
      void computePosition(words, floating, {
        placement: "bottom-start",
        strategy: "fixed",
        middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 }), hide()],
      }).then(({ x, y, middlewareData }) => {
        floating.style.left = `${x}px`;
        floating.style.top = `${y}px`;
        outOfView = !shown || (middlewareData.hide?.referenceHidden ?? false);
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
    comments.closeFocus();
    if (editor.isEditable && !editor.isDestroyed) editor.view.focus();
  }

  // A click elsewhere closes the card, unless it would throw away a comment being written.
  function pointerdown(event: PointerEvent): void {
    if (!(event.target instanceof Node) || card === undefined || card.contains(event.target)) return;
    if (comments.focus.kind === "composing" && composer?.hasDraft() === true) return;
    comments.closeFocus();
  }

  // Escape is the card's unless something above it, such as a dialog, already took it.
  function keydown(event: KeyboardEvent): void {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    const dialog = target?.closest("dialog, [role='dialog']");
    if (dialog !== null && dialog !== undefined && dialog !== card) return;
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
    <p class="quote">{focus.anchor.quote}</p>
    {#if comments.actionError !== undefined}<p class="problem" role="alert">{comments.actionError}</p>{/if}
    <CommentComposer
      bind:this={composer}
      label="Comment"
      action="Comment"
      placeholder="Add a comment…"
      autofocus
      onsend={(body) => comments.create(body)}
      oncancel={close}
    />
  {:else if thread !== undefined}
    <CommentThread
      {thread}
      detached={false}
      canComment={comments.canComment}
      error={comments.actionError}
      draft={comments.draftOf(thread.id)}
      ondraft={(body) => comments.setDraft(thread.id, body)}
      onreply={(body) => comments.reply(thread.id, body)}
      onstatus={(status) => void comments.setStatus(thread.id, status)}
      onclose={close}
    />
  {/if}
</div>

<style>
  .popover {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: min(320px, calc(100vw - 16px));
    max-height: min(440px, calc(100vh - 16px));
    overflow-y: auto;
    padding: 12px;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 10px;
    box-shadow: var(--dialog-shadow);
  }

  .popover.out-of-view {
    visibility: hidden;
  }

  .quote {
    margin: 0;
    padding-left: 8px;
    font-size: 12px;
    line-height: 1.45;
    color: var(--tx-3);
    border-left: 2px dashed light-dark(#d9930f, #e0a43a);
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .problem {
    margin: 0;
  }
</style>

<!--
  One comment thread as a card, for Desktop's popover and Comments panel and Mobile's CommentSheet. It offers only what
  the thread's rights (`canComment`, `canResolve`, each comment's `mine`) allow, asks before deleting, and keeps focus
  on the card as comments come and go.
-->
<script lang="ts">
  import { tick } from "svelte";
  import { initialOf, type CommentReplySummary, type CommentStatus, type CommentThreadSummary } from "../../bridge";
  import { formatEdited } from "../format";
  import { tooltip } from "../tooltip.svelte";
  import ActionSheet from "./ActionSheet.svelte";
  import CommentComposer from "./CommentComposer.svelte";
  import ContextMenu, { type MenuAction } from "./ContextMenu.svelte";
  import Icon from "./Icon.svelte";
  import ReplyField from "./ReplyField.svelte";

  let {
    thread,
    quote,
    detached,
    canComment,
    error,
    draft,
    sending = false,
    mobile = false,
    ondraft,
    onreply,
    onstatus,
    onedit,
    ondelete,
    onclose,
  }: {
    thread: CommentThreadSummary;
    /** The thread's words, shown above it where the card is not beside them. */
    quote?: string;
    /** True once the words the thread is on are gone from the Page. */
    detached: boolean;
    canComment: boolean;
    /** Why the last action on the thread failed. */
    error: string | undefined;
    /** Unsent reply text owned by the controller. */
    draft: string;
    /** Whether a reply is currently in flight for this thread. */
    sending?: boolean;
    /** Touch layout: always shows reply action buttons and opens an ActionSheet instead of a ContextMenu. */
    mobile?: boolean;
    ondraft: (body: string) => void;
    onreply: (body: string) => Promise<boolean>;
    onstatus: (status: CommentStatus) => Promise<void> | void;
    /** Replaces the text of one of the Account's comments; resolves true once saved. */
    onedit: (commentId: string, body: string) => Promise<boolean>;
    /** Deletes one of the Account's comments; the first deletes the thread. */
    ondelete: (commentId: string) => void;
    /** Shows a close button. */
    onclose?: () => void;
  } = $props();

  const resolved = $derived(thread.status === "resolved");
  const opening = $derived(thread.replies[0]);
  const answers = $derived(thread.replies.slice(1));
  let menu = $state<{ commentId: string; at: { x: number; y: number; edge: "right" }; trigger: HTMLElement }>();
  let confirming = $state<string>();
  let editing = $state<{ commentId: string; text: string; saving: boolean }>();

  let expanded = $state(false);
  // Long threads show their latest two replies until asked for the rest.
  const hidden = $derived(expanded || answers.length <= 2 ? [] : answers.slice(0, -2));
  const shownAnswers = $derived(answers.slice(hidden.length));

  // Replies arriving from elsewhere can push the reply being edited, confirmed, or acted on into the folded part, so
  // the thread unfolds rather than take it from under the user.
  $effect.pre(() => {
    const held = [editing?.commentId, confirming, menu?.commentId];
    if (hidden.some((reply) => held.includes(reply.id))) expanded = true;
  });
  // A comment deleted elsewhere, or losing comment permission (e.g. Held Space), closes any open mutation UI on it.
  $effect.pre(() => {
    const editable = (commentId: string | undefined): boolean => {
      if (!canComment || commentId === undefined) return false;
      return thread.replies.some((reply) => reply.id === commentId && reply.mine);
    };
    if (menu !== undefined && !editable(menu.commentId)) menu = undefined;
    if (confirming !== undefined && !editable(confirming)) confirming = undefined;
    if (editing !== undefined && !editable(editing.commentId)) editing = undefined;
  });

  let root = $state<HTMLDivElement>();

  // Puts focus back on a comment's actions once its editor or confirmation closes, or on the reply field when the
  // comment is gone, so it never drops to the page.
  function refocus(commentId?: string): void {
    void tick().then(() => {
      const actions =
        commentId === undefined
          ? null
          : root?.querySelector<HTMLElement>(`[data-actions-for="${CSS.escape(commentId)}"]`);
      const target = actions ?? root?.querySelector<HTMLElement>("textarea") ?? root?.querySelector("button");
      target?.focus({ preventScroll: true });
    });
  }

  const plural = (count: number): string => (count === 1 ? "reply" : "replies");

  async function saveEdit(body: string): Promise<void> {
    if (editing === undefined) return;
    const { commentId } = editing;
    // Saving the words unchanged only closes the editor, so the comment is not marked edited.
    if (thread.replies.find((reply) => reply.id === commentId)?.body === body) {
      cancelEdit();
      return;
    }
    editing = { ...editing, saving: true };
    const saved = await onedit(commentId, body);
    // Another comment's editor may have opened meanwhile; it keeps its words.
    if (editing?.commentId !== commentId) return;
    editing = saved ? undefined : { commentId, text: body, saving: false };
    if (saved) refocus(commentId);
  }

  let pendingStatus: CommentStatus | undefined;
  let lastThreadId: string | undefined;

  $effect(() => {
    if (thread.id !== lastThreadId) {
      lastThreadId = thread.id;
      pendingStatus = undefined;
    }
  });

  $effect(() => {
    if (error !== undefined) pendingStatus = undefined;
  });

  $effect(() => {
    const status = thread.status;
    if (pendingStatus === undefined || status !== pendingStatus) return;
    pendingStatus = undefined;
    void tick().then(() => {
      root?.querySelector<HTMLElement>("[data-status-action]")?.focus({ preventScroll: true });
    });
  });

  function changeStatus(next: CommentStatus): void {
    const hadFocus = root?.contains(document.activeElement) === true;
    pendingStatus = hadFocus ? next : undefined;
    void onstatus(next);
  }

  function cancelEdit(): void {
    const commentId = editing?.commentId;
    editing = undefined;
    refocus(commentId);
  }

  function cancelDelete(): void {
    const commentId = confirming;
    confirming = undefined;
    refocus(commentId);
  }

  function remove(commentId: string): void {
    confirming = undefined;
    ondelete(commentId);
    refocus();
  }

  // Names a comment apart from the others, since one author often writes several.
  const nameOf = (reply: CommentReplySummary): string => {
    const index = answers.indexOf(reply);
    return index === -1 ? "the comment" : `reply ${index + 1}`;
  };

  // Built from a plain ID, since the menu closes, dropping `menu`, before the chosen action runs.
  function actionsFor(commentId: string): MenuAction[] {
    const comment = thread.replies.find((reply) => reply.id === commentId);
    const noun = thread.replies[0]?.id === commentId ? "comment" : "reply";
    return [
      {
        label: `Edit ${noun}`,
        icon: "rename",
        run: () => {
          confirming = undefined;
          editing = { commentId, text: comment?.body ?? "", saving: false };
        },
      },
      {
        label: `Delete ${noun}`,
        icon: "trash",
        destructive: true,
        dividerBefore: true,
        run: () => {
          editing = undefined;
          confirming = commentId;
        },
      },
    ];
  }

  function openMenu(commentId: string, button: HTMLElement): void {
    const rect = button.getBoundingClientRect();
    menu = { commentId, at: { x: rect.right, y: rect.bottom + 4, edge: "right" }, trigger: button };
  }
</script>

{#snippet moreButton(reply: CommentReplySummary, hoverOnly: boolean)}
  <button
    type="button"
    class="tool"
    class:hover-only={hoverOnly && !mobile}
    class:open={menu?.commentId === reply.id}
    aria-label="More actions for {nameOf(reply)}"
    data-actions-for={reply.id}
    aria-haspopup="menu"
    aria-expanded={menu?.commentId === reply.id}
    onclick={(event) => openMenu(reply.id, event.currentTarget)}
  >
    <Icon name="more" />
  </button>
{/snippet}

{#snippet byline(reply: CommentReplySummary)}
  <span class="avatar" aria-hidden="true">{initialOf(reply.author.displayName, "?")}</span>
  <span class="who">
    <span class="author">{reply.author.displayName}</span>
    <span class="when">{reply.pending ? "Sending…" : formatEdited(reply.createdAt, Date.now())}</span>
    {#if reply.editedAt !== null}<span class="edited">(edited)</span>{/if}
  </span>
{/snippet}

{#snippet words(reply: CommentReplySummary)}
  {#if editing?.commentId === reply.id}
    <div class="indent">
      <CommentComposer
        label="Edit comment"
        action="Save"
        placeholder="Comment…"
        value={editing.text}
        sending={editing.saving}
        {mobile}
        onchange={(text) => {
          if (editing !== undefined) editing = { ...editing, text };
        }}
        onsend={saveEdit}
        oncancel={cancelEdit}
      />
    </div>
  {:else}
    <p class="body indent">{reply.body}</p>
  {/if}
{/snippet}

<div class="thread" class:resolved class:mobile bind:this={root}>
  {#if resolved}
    <div class="strip">
      <span class="strip-label"><Icon name="check" /> Resolved</span>
      {#if thread.canResolve}
        <button type="button" class="strip-action" data-status-action onclick={() => changeStatus("open")}>
          Reopen
        </button>
      {/if}
    </div>
  {/if}

  {#if detached}
    <p class="gone"><Icon name="info" /> Referenced text removed</p>
  {:else if quote !== undefined}
    <p class="quote"><span class="bar" aria-hidden="true"></span><span class="quote-text">“{quote}”</span></p>
  {/if}

  <div class="main">
    <ol class="comments" aria-label="Comments">
      {#if opening !== undefined}
        <li class="comment root" aria-label="Comment by {opening.author.displayName}">
          <div class="head">
            {@render byline(opening)}
            <div class="tools">
              {#if thread.canResolve && !resolved}
                <button
                  type="button"
                  class="tool"
                  data-status-action
                  aria-label="Resolve"
                  {@attach tooltip({ label: "Resolve", side: "bottom" })}
                  onclick={() => changeStatus("resolved")}
                >
                  <Icon name="check" />
                </button>
              {/if}
              {#if canComment && opening.mine}{@render moreButton(opening, false)}{/if}
              {#if onclose !== undefined}
                <button type="button" class="tool" aria-label="Close comment" onclick={onclose}>
                  <Icon name="close" />
                </button>
              {/if}
            </div>
          </div>
          {@render words(opening)}
        </li>
      {/if}

      {#if answers.length > 0}
        <li class="replies">
          {#if hidden.length > 0}
            <button type="button" class="more-replies" onclick={() => (expanded = true)}>
              <span class="stack" aria-hidden="true">
                {#each hidden.slice(0, 3) as reply (reply.id)}
                  <span class="mini">{initialOf(reply.author.displayName, "?")}</span>
                {/each}
              </span>
              Show {hidden.length} more {plural(hidden.length)}
            </button>
          {/if}
          <ol class="reply-list">
            {#each shownAnswers as reply (reply.id)}
              <li class="comment reply" aria-label="Reply {answers.indexOf(reply) + 1} by {reply.author.displayName}">
                <div class="head">
                  {@render byline(reply)}
                  {#if canComment && reply.mine}<div class="tools">{@render moreButton(reply, true)}</div>{/if}
                </div>
                {@render words(reply)}
                {#if confirming === reply.id}
                  <div class="confirm inline-confirm indent" role="group" aria-label="Confirm delete">
                    <span class="confirm-text">Delete reply?</span>
                    <button type="button" class="quiet" onclick={cancelDelete}>Cancel</button>
                    <button type="button" class="danger" onclick={() => remove(reply.id)}>Delete</button>
                  </div>
                {/if}
              </li>
            {/each}
          </ol>
        </li>
      {/if}
    </ol>

    {#if error !== undefined}<p class="problem" role="alert">{error}</p>{/if}
  </div>

  {#if opening !== undefined && confirming === opening.id}
    <div class="confirm footer-confirm" role="group" aria-label="Confirm delete">
      <span class="confirm-text">
        {answers.length > 0 ? `Delete thread & ${answers.length} ${plural(answers.length)}?` : "Delete this comment?"}
      </span>
      <button type="button" class="quiet" onclick={cancelDelete}>Cancel</button>
      <button type="button" class="danger" onclick={() => remove(opening.id)}>Delete</button>
    </div>
  {:else if canComment}
    <div class="footer">
      {#key thread.id}
        <ReplyField value={draft} {sending} {mobile} onchange={ondraft} onsend={onreply} />
      {/key}
    </div>
  {/if}
</div>

{#if canComment && menu !== undefined}
  {#if mobile}
    <ActionSheet label="Comment actions" actions={actionsFor(menu.commentId)} onclose={() => (menu = undefined)} />
  {:else}
    <ContextMenu
      label="Comment actions"
      at={menu.at}
      trigger={menu.trigger}
      actions={actionsFor(menu.commentId)}
      onclose={() => (menu = undefined)}
    />
  {/if}
{/if}

<style>
  .thread {
    --danger-soft: color-mix(in srgb, var(--ember-text) 10%, var(--bg-2));
    --danger-line: color-mix(in srgb, var(--ember-text) 24%, var(--bg-2));
    --done: var(--moss-text);
    --done-soft: color-mix(in srgb, var(--moss-text) 12%, var(--bg-2));

    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 14px;
  }

  .strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px 6px 12px;
    font-size: 1.2rem;
    background: var(--done-soft);
    border-bottom: 1px solid color-mix(in srgb, var(--done) 15%, transparent);
  }

  .strip-label {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-weight: 500;
    color: var(--done);
  }

  .strip-label :global(svg) {
    width: 14px;
    height: 14px;
  }

  .strip-action {
    padding: 2px 8px;
    font-size: 1.15rem;
    font-weight: 600;
    color: var(--done);
    background: none;
    border-radius: 6px;
  }

  .strip-action:hover {
    background: color-mix(in srgb, var(--done) 10%, transparent);
  }

  .gone,
  .quote {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin: 0;
    padding: 10px 12px 0;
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
    background: color-mix(in srgb, var(--done) 50%, transparent);
  }

  .quote-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .main {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 12px 8px;
  }

  .comments,
  .reply-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .replies {
    padding-top: 12px;
    border-top: 1px solid var(--bg-3);
  }

  .comment {
    --avatar: 22px;
    --indent: 30px;

    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .comment.reply {
    --avatar: 20px;
    --indent: 28px;

    gap: 2px;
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
    width: var(--avatar);
    height: var(--avatar);
    font-size: 1.1rem;
    font-weight: 600;
    color: var(--tx);
    background: var(--bg-4);
    border-radius: 50%;
  }

  .reply .avatar {
    font-size: 1rem;
  }

  .who {
    display: flex;
    flex: 1;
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

  .when,
  .edited {
    flex: none;
    font-size: 1.15rem;
    color: var(--tx-3);
    white-space: nowrap;
  }

  .edited {
    font-size: 1.1rem;
    color: var(--tx-4);
  }

  .tools {
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
  }

  .tool {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .tool:hover,
  .tool.open {
    color: var(--tx);
    background: var(--bg-3);
  }

  .tool :global(svg) {
    width: 14px;
    height: 14px;
  }

  .hover-only {
    opacity: 0;
  }

  .comment:hover .hover-only,
  .hover-only:focus-visible,
  .hover-only.open {
    opacity: 1;
  }

  @media (hover: none) {
    .hover-only {
      opacity: 1;
    }
  }

  /* A comment's words and their controls line up with its author's name, past the avatar. */
  .indent {
    margin-left: var(--indent);
  }

  .body {
    margin-top: 0;
    margin-bottom: 0;
    font-size: 1.3rem;
    line-height: 1.5;
    color: var(--tx);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    user-select: text;
  }

  .more-replies {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    margin-bottom: 8px;
    padding: 6px 8px;
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--tx-3);
    text-align: left;
    background: none;
    border-radius: 8px;
  }

  .more-replies:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .stack {
    display: flex;
  }

  .mini {
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--tx);
    background: var(--bg-4);
    border: 1px solid var(--bg-2);
    border-radius: 50%;
  }

  .mini + .mini {
    margin-left: -6px;
  }

  .confirm {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .confirm-text {
    flex: 1;
    min-width: 0;
    font-size: 1.25rem;
    font-weight: 500;
    color: var(--tx);
    white-space: nowrap;
  }

  .confirm button {
    padding: 4px 10px;
    border-radius: 7px;
  }

  .inline-confirm {
    margin-top: 8px;
    padding: 4px 4px 4px 10px;
    background: var(--danger-soft);
    border: 1px solid var(--danger-line);
    border-radius: 8px;
  }

  .inline-confirm .confirm-text {
    font-size: 1.2rem;
  }

  .inline-confirm button {
    padding: 2px 8px;
    font-size: 1.2rem;
    border-radius: 6px;
  }

  .footer-confirm {
    padding: 8px 8px 8px 12px;
    background: var(--danger-soft);
    border-top: 1px solid var(--danger-line);
  }

  .footer {
    padding: 2px 12px 12px;
  }

  .problem {
    margin: 0;
  }

  .thread.mobile .tool {
    min-width: 36px;
    min-height: 36px;
  }

  .thread.mobile .strip-action,
  .thread.mobile .more-replies,
  .thread.mobile .confirm button {
    min-height: 36px;
    padding: 0 12px;
    font-size: 1.35rem;
  }
</style>

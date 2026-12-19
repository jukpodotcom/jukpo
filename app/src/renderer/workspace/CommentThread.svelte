<!--
  One comment thread as a card, in the popover or the Comments panel: its comments oldest first, Resolve or Reopen for
  those allowed to, Edit and Delete on the Account's own comments, and a reply field for those who may comment.
  Deleting asks first, and deleting the first comment deletes the whole thread.
-->
<script lang="ts">
  import { initialOf, type CommentReplySummary, type CommentStatus, type CommentThreadSummary } from "../../bridge";
  import { formatEdited } from "../format";
  import { tooltip } from "../tooltip.svelte";
  import CommentComposer from "./CommentComposer.svelte";
  import ContextMenu, { type MenuAction } from "./ContextMenu.svelte";
  import Icon from "./Icon.svelte";

  let {
    thread,
    quote,
    detached,
    canComment,
    error,
    draft,
    sending = false,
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
    ondraft: (body: string) => void;
    onreply: (body: string) => Promise<boolean>;
    onstatus: (status: CommentStatus) => void;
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
  let expanded = $state(false);
  // Long threads show their latest two replies until asked for the rest.
  const hidden = $derived(expanded || answers.length <= 2 ? [] : answers.slice(0, -2));
  const shownAnswers = $derived(answers.slice(hidden.length));

  let menu = $state<{ commentId: string; at: { x: number; y: number; edge: "right" }; trigger: HTMLElement }>();
  let confirming = $state<string>();
  let editing = $state<{ commentId: string; text: string; saving: boolean }>();

  const plural = (count: number): string => (count === 1 ? "reply" : "replies");

  async function saveEdit(body: string): Promise<boolean> {
    if (editing === undefined) return false;
    const { commentId } = editing;
    editing = { ...editing, saving: true };
    const saved = await onedit(commentId, body);
    editing = saved ? undefined : { commentId, text: body, saving: false };
    return saved;
  }

  function remove(commentId: string): void {
    confirming = undefined;
    ondelete(commentId);
  }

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
    class:hover-only={hoverOnly}
    class:open={menu?.commentId === reply.id}
    aria-label="More actions for this comment"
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
        autofocus
        onchange={(text) => {
          if (editing !== undefined) editing = { ...editing, text };
        }}
        onsend={saveEdit}
        oncancel={() => (editing = undefined)}
      />
    </div>
  {:else}
    <p class="body indent">{reply.body}</p>
  {/if}
{/snippet}

<div class="thread" class:resolved>
  {#if resolved}
    <div class="strip">
      <span class="strip-label"><Icon name="check" /> Resolved</span>
      {#if thread.canResolve}
        <button type="button" class="strip-action" onclick={() => onstatus("open")}>Reopen</button>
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
              {#if thread.canResolve}
                <button
                  type="button"
                  class="tool"
                  class:done={resolved}
                  aria-label="Resolve"
                  aria-pressed={resolved}
                  {@attach tooltip({ label: resolved ? "Reopen" : "Resolve", side: "bottom" })}
                  onclick={() => onstatus(resolved ? "open" : "resolved")}
                >
                  <Icon name="check" />
                </button>
              {/if}
              {#if opening.mine}{@render moreButton(opening, false)}{/if}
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
              <li class="comment reply" aria-label="Comment by {reply.author.displayName}">
                <div class="head">
                  {@render byline(reply)}
                  {#if reply.mine}<div class="tools">{@render moreButton(reply, true)}</div>{/if}
                </div>
                {@render words(reply)}
                {#if confirming === reply.id}
                  <div class="confirm inline-confirm indent" role="group" aria-label="Confirm delete">
                    <span class="confirm-text">Delete reply?</span>
                    <button type="button" class="quiet" onclick={() => (confirming = undefined)}>Cancel</button>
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
      <button type="button" class="quiet" onclick={() => (confirming = undefined)}>Cancel</button>
      <button type="button" class="danger" onclick={() => remove(opening.id)}>Delete</button>
    </div>
  {:else if canComment}
    <div class="footer">
      {#key thread.id}
        <CommentComposer
          label="Reply"
          action="Reply"
          placeholder="Reply…"
          value={draft}
          {sending}
          onchange={ondraft}
          onsend={onreply}
        />
      {/key}
    </div>
  {/if}
</div>

{#if menu !== undefined}
  <ContextMenu
    label="Comment actions"
    at={menu.at}
    trigger={menu.trigger}
    actions={actionsFor(menu.commentId)}
    onclose={() => (menu = undefined)}
  />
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
    font-size: 12px;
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
    font-size: 11.5px;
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
    font-size: 11.5px;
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
    font-size: 11px;
    font-weight: 600;
    color: var(--tx);
    background: var(--bg-4);
    border-radius: 50%;
  }

  .reply .avatar {
    font-size: 10px;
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
    font-size: 12.5px;
    font-weight: 600;
    color: var(--tx);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .when,
  .edited {
    flex: none;
    font-size: 11.5px;
    color: var(--tx-3);
    white-space: nowrap;
  }

  .edited {
    font-size: 11px;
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

  .tool.done {
    color: var(--done);
    background: var(--done-soft);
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
    font-size: 13px;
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
    font-size: 12px;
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
    font-size: 9px;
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
    font-size: 12.5px;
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
    font-size: 12px;
  }

  .inline-confirm button {
    padding: 2px 8px;
    font-size: 12px;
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
</style>

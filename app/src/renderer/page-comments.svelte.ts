// One Page's comment threads as its editor and Comments panel show them: what has focus, whether the panel is open
// and on which tab, unsent drafts, sends in flight, and each thread's last failure. Loads land in call order, and focus
// follows the threads as they reload and the Account's right to comment, so a vanished thread or a withdrawn right
// never lingers on screen.
import { createSubscriber, SvelteMap, SvelteSet } from "svelte/reactivity";
import type { CommentAnchor, CommentStatus, CommentsBridge, CommentThreadSummary } from "../bridge";

/** What the Page's comments are focused on: nothing, a new comment on a span, or one thread. */
export type CommentFocus =
  | { readonly kind: "idle" }
  | { readonly kind: "composing"; readonly anchor: CommentAnchor }
  | { readonly kind: "thread"; readonly threadId: string; readonly via: "highlight" | "panel" };

export type CommentsTab = "open" | "resolved";

export type CommentedPage = { readonly accountId: string; readonly spaceId: string; readonly noteId: string };

export type PageComments = {
  /** The Page's threads in the order they were opened. */
  readonly threads: readonly CommentThreadSummary[];
  readonly focus: CommentFocus;
  readonly panelOpen: boolean;
  readonly tab: CommentsTab;
  readonly canComment: boolean;
  /** Unsent text of the new comment being written; fixed while it is being sent. */
  readonly composeDraft: string;
  /** Whether a new comment is currently being sent. */
  readonly creating: boolean;
  /** Why the focused new comment last failed, or the focused thread's last action did, until that is tried again. */
  readonly actionError: string | undefined;
  /** Loads the threads again; a load that ends after a newer one began, or after `close`, is dropped. */
  reload(): Promise<void>;
  /** Stops loading and reporting once the Page closes; comments already being sent still finish. */
  close(): void;
  /** Withdrawing the right to comment ends a comment being written. */
  setCanComment(canComment: boolean): void;
  /** Starts composing on `anchor`, unless a non-empty draft is already open; returns whether it started. */
  startComposing(anchor: CommentAnchor): boolean;
  setComposeDraft(body: string): void;
  openThread(threadId: string, via: "highlight" | "panel"): void;
  closeFocus(): void;
  togglePanel(): void;
  setTab(tab: CommentsTab): void;
  /** Opens a thread on the span being commented and focuses it; false, with `actionError` set, when it failed. */
  create(body: string): Promise<boolean>;
  /** False, with `actionError` set, when the reply failed or one is already in flight for `threadId`. */
  reply(threadId: string, body: string): Promise<boolean>;
  /** Whether a reply is currently in flight for `threadId`. */
  isReplying(threadId: string): boolean;
  /** The unsent reply text kept for `threadId` across layout switches (drawer <-> margin). */
  draftOf(threadId: string): string;
  /** Ignored while a reply to `threadId` is being sent, so the reply that lands is the draft it clears. */
  setDraft(threadId: string, body: string): void;
  setStatus(threadId: string, status: CommentStatus): Promise<void>;
  /** Replaces the text of the Account's own comment; false, with `actionError` set, when it failed. */
  editComment(threadId: string, commentId: string, body: string): Promise<boolean>;
  /** Deletes the Account's own comment, or the whole thread when it is the first; a failure lands in `actionError`. */
  deleteComment(threadId: string, commentId: string): Promise<void>;
};

const idle: CommentFocus = { kind: "idle" };

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function createPageComments(
  comments: CommentsBridge,
  page: CommentedPage,
  options: { canComment: boolean; onerror: (error: unknown) => void },
): PageComments {
  const { accountId, spaceId, noteId } = page;
  let threads: readonly CommentThreadSummary[] = [];
  let focus: CommentFocus = idle;
  let panelOpen = false;
  let tab: CommentsTab = "open";
  let canComment = options.canComment;
  let composeDraft = "";
  let creating = false;
  let composeError: string | undefined;
  const threadDrafts = new SvelteMap<string, string>();
  const threadReplying = new SvelteSet<string>();
  const threadErrors = new SvelteMap<string, string>();
  // Only a thread's latest action may report its failure, so an older response never overwrites a newer outcome.
  const threadActionSeq = new SvelteMap<string, number>();
  let loads = 0;
  let closed = false;
  let notify: (() => void) | undefined;
  const subscribe = createSubscriber((update) => {
    notify = update;
    return () => {
      notify = undefined;
    };
  });

  function changed(): void {
    notify?.();
  }

  // The draft has its own subscriber, so typing a comment wakes only the composer, not everything watching the
  // threads and focus (such as the editor redrawing every span).
  let notifyDraft: (() => void) | undefined;
  const subscribeDraft = createSubscriber((update) => {
    notifyDraft = update;
    return () => {
      notifyDraft = undefined;
    };
  });

  function setDraftText(body: string): void {
    composeDraft = body;
    notifyDraft?.();
  }

  const hasThread = (threadId: string): boolean => threads.some((thread) => thread.id === threadId);
  const hasComposeDraft = (): boolean => focus.kind === "composing" && composeDraft.trim().length > 0;

  // Leaving a new comment discards it; a thread's failure stays with the thread until that action is tried again.
  function focusOn(next: CommentFocus): void {
    if (focus.kind === "composing") {
      setDraftText("");
      composeError = undefined;
    }
    focus = next;
    changed();
  }

  function setThreads(next: readonly CommentThreadSummary[]): void {
    threads = next;
    for (const threadId of threadDrafts.keys()) {
      if (!hasThread(threadId)) threadDrafts.delete(threadId);
    }
    for (const threadId of threadErrors.keys()) {
      if (!hasThread(threadId)) threadErrors.delete(threadId);
    }
    if (focus.kind === "thread") {
      const { threadId } = focus;
      const current = threads.find((each) => each.id === threadId);
      if (current === undefined || (panelOpen && current.status !== tab)) focus = idle;
    }
    changed();
  }

  async function reload(): Promise<void> {
    if (closed) return;
    const load = ++loads;
    try {
      const next = await comments.list(accountId, spaceId, noteId);
      if (load === loads) setThreads(next);
    } catch (error) {
      if (load === loads) options.onerror(error);
    }
  }

  // Starts an action on `threadId`; the returned report records its failure unless a newer action has started.
  function beginThreadAction(threadId: string): (error: unknown) => void {
    const seq = (threadActionSeq.get(threadId) ?? 0) + 1;
    threadActionSeq.set(threadId, seq);
    threadErrors.delete(threadId);
    changed();
    return (error) => {
      if (threadActionSeq.get(threadId) === seq) threadErrors.set(threadId, errorMessage(error));
    };
  }

  return {
    get threads() {
      subscribe();
      return threads;
    },
    get focus() {
      subscribe();
      return focus;
    },
    get panelOpen() {
      subscribe();
      return panelOpen;
    },
    get tab() {
      subscribe();
      return tab;
    },
    get canComment() {
      subscribe();
      return canComment;
    },
    get composeDraft() {
      subscribeDraft();
      return composeDraft;
    },
    get creating() {
      subscribe();
      return creating;
    },
    get actionError() {
      subscribe();
      if (focus.kind === "composing") return composeError;
      return focus.kind === "thread" ? threadErrors.get(focus.threadId) : undefined;
    },
    reload,
    close() {
      closed = true;
      loads++;
    },
    setCanComment(next) {
      if (next === canComment) return;
      canComment = next;
      if (!canComment && focus.kind === "composing") focusOn(idle);
      else changed();
    },
    startComposing(anchor) {
      if (!canComment || hasComposeDraft() || creating) return false;
      focusOn({ kind: "composing", anchor });
      return true;
    },
    setComposeDraft(body) {
      if (!creating && focus.kind === "composing") setDraftText(body);
    },
    openThread(threadId, via) {
      if (hasComposeDraft() || creating) return;
      const thread = threads.find((each) => each.id === threadId);
      if (thread === undefined) return;
      // The panel shows the thread wherever it was opened from.
      tab = thread.status;
      focusOn({ kind: "thread", threadId, via });
    },
    closeFocus() {
      if (creating && focus.kind === "composing") return;
      focusOn(idle);
    },
    togglePanel() {
      panelOpen = !panelOpen;
      if (!panelOpen && focus.kind === "thread") focus = idle;
      changed();
    },
    setTab(next) {
      tab = next;
      if (focus.kind === "thread") {
        const { threadId } = focus;
        const current = threads.find((each) => each.id === threadId);
        if (current === undefined || current.status !== next) focus = idle;
      }
      changed();
    },
    async create(body) {
      const draft = focus;
      if (draft.kind !== "composing" || !canComment || creating) return false;
      creating = true;
      composeError = undefined;
      changed();
      try {
        const created = await comments.create(accountId, spaceId, noteId, draft.anchor, body);
        if (!hasThread(created.id)) setThreads([...threads, created]);
        if (focus === draft) {
          tab = "open";
          focusOn({ kind: "thread", threadId: created.id, via: "highlight" });
        }
        return true;
      } catch (error) {
        if (focus === draft) composeError = errorMessage(error);
        return false;
      } finally {
        creating = false;
        changed();
        void reload();
      }
    },
    async reply(threadId, body) {
      if (!canComment || threadReplying.has(threadId)) return false;
      threadReplying.add(threadId);
      const fail = beginThreadAction(threadId);
      try {
        await comments.reply(accountId, spaceId, noteId, threadId, body);
        threadDrafts.delete(threadId);
        return true;
      } catch (error) {
        fail(error);
        return false;
      } finally {
        threadReplying.delete(threadId);
        changed();
        void reload();
      }
    },
    isReplying(threadId) {
      subscribe();
      return threadReplying.has(threadId);
    },
    draftOf(threadId) {
      subscribe();
      return threadDrafts.get(threadId) ?? "";
    },
    setDraft(threadId, body) {
      if (threadReplying.has(threadId)) return;
      if (body === "") threadDrafts.delete(threadId);
      else threadDrafts.set(threadId, body);
    },
    async setStatus(threadId, status) {
      const fail = beginThreadAction(threadId);
      try {
        await comments.setStatus(accountId, spaceId, noteId, threadId, status);
      } catch (error) {
        fail(error);
      } finally {
        changed();
        void reload();
      }
    },
    async editComment(threadId, commentId, body) {
      const fail = beginThreadAction(threadId);
      try {
        await comments.edit(accountId, spaceId, noteId, threadId, commentId, body);
        return true;
      } catch (error) {
        fail(error);
        return false;
      } finally {
        changed();
        void reload();
      }
    },
    async deleteComment(threadId, commentId) {
      const fail = beginThreadAction(threadId);
      try {
        await comments.delete(accountId, spaceId, noteId, threadId, commentId);
      } catch (error) {
        fail(error);
      } finally {
        changed();
        void reload();
      }
    },
  };
}

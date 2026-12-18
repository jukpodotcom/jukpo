// One Page's comment threads as its editor and Comments panel show them: what has focus, whether the panel is open
// and on which tab, unsent drafts and in-flight sends, and per-thread errors. Loads land in call order, and focus
// follows the threads as they reload and the Account's right to comment, so a vanished thread or a withdrawn right
// never lingers on screen.
import { createSubscriber, SvelteMap, SvelteSet } from "svelte/reactivity";
import type { CommentAnchor, CommentStatus, CommentsBridge, CommentThreadSummary } from "../bridge";

/** What the Page's comments are focused on: nothing, a new comment on a span, or one thread. */
export type CommentFocus =
  | { readonly kind: "idle" }
  | { readonly kind: "composing"; readonly from: number; readonly to: number; readonly anchor: CommentAnchor }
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
  /** Unsent text for the active new-comment composer. */
  readonly composeDraft: string;
  /** Whether a new comment is currently being sent. */
  readonly creating: boolean;
  /** Why the last action on the currently focused draft or thread failed, until the next action or focus change. */
  readonly actionError: string | undefined;
  /** Loads the threads again; a load that ends after a newer one began is dropped. */
  reload(): Promise<void>;
  /** Withdrawing the right to comment ends a comment being written. */
  setCanComment(canComment: boolean): void;
  /** Starts composing on `anchor`, unless a non-empty draft is already open; returns whether it started. */
  startComposing(from: number, to: number, anchor: CommentAnchor): boolean;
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
  setDraft(threadId: string, body: string): void;
  setStatus(threadId: string, status: CommentStatus): Promise<void>;
};

type DraftEntry = { text: string; rev: number };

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
  let composeDraft: DraftEntry = { text: "", rev: 0 };
  let creating = false;
  let composeError: string | undefined;
  const threadDrafts = new SvelteMap<string, DraftEntry>();
  const threadReplying = new SvelteSet<string>();
  const threadErrors = new SvelteMap<string, string>();
  // Only a thread's latest action may report its failure, so an older response never overwrites a newer outcome.
  const threadActionSeq = new SvelteMap<string, number>();
  let loads = 0;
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

  const hasThread = (threadId: string): boolean => threads.some((thread) => thread.id === threadId);
  const hasComposeDraft = (): boolean => focus.kind === "composing" && composeDraft.text.trim().length > 0;

  function clearFocusError(): void {
    if (focus.kind === "composing") composeError = undefined;
    else if (focus.kind === "thread") threadErrors.delete(focus.threadId);
  }

  function focusOn(next: CommentFocus): void {
    clearFocusError();
    if (focus.kind === "composing" && next.kind !== "composing") {
      composeDraft = { text: "", rev: composeDraft.rev + 1 };
    }
    focus = next;
    clearFocusError();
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
      if (current === undefined || (panelOpen && current.status !== tab)) {
        threadErrors.delete(threadId);
        focus = idle;
      }
    }
    changed();
  }

  async function reload(): Promise<void> {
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
      subscribe();
      return composeDraft.text;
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
    setCanComment(next) {
      if (next === canComment) return;
      canComment = next;
      if (!canComment && focus.kind === "composing") {
        composeDraft = { text: "", rev: composeDraft.rev + 1 };
        composeError = undefined;
        focus = idle;
      }
      changed();
    },
    startComposing(from, to, anchor) {
      if (!canComment || hasComposeDraft() || creating) return false;
      composeDraft = { text: "", rev: composeDraft.rev + 1 };
      composeError = undefined;
      focus = { kind: "composing", from, to, anchor };
      changed();
      return true;
    },
    setComposeDraft(body) {
      if (body === composeDraft.text) return;
      composeDraft = { text: body, rev: composeDraft.rev + 1 };
      changed();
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
      if (!panelOpen && focus.kind === "thread") {
        threadErrors.delete(focus.threadId);
        focus = idle;
      }
      changed();
    },
    setTab(next) {
      tab = next;
      if (focus.kind === "thread") {
        const { threadId } = focus;
        const current = threads.find((each) => each.id === threadId);
        if (current === undefined || current.status !== next) {
          threadErrors.delete(threadId);
          focus = idle;
        }
      }
      changed();
    },
    async create(body) {
      const draft = focus;
      if (draft.kind !== "composing" || !canComment || creating) return false;
      const submittedRev = composeDraft.rev;
      creating = true;
      composeError = undefined;
      changed();
      try {
        const created = await comments.create(accountId, spaceId, noteId, draft.anchor, body);
        if (!hasThread(created.id)) setThreads([...threads, created]);
        if (composeDraft.rev === submittedRev) composeDraft = { text: "", rev: submittedRev + 1 };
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
      const submitted = threadDrafts.get(threadId);
      threadReplying.add(threadId);
      const fail = beginThreadAction(threadId);
      try {
        await comments.reply(accountId, spaceId, noteId, threadId, body);
        // Words typed after sending stay as the next draft.
        if (threadDrafts.get(threadId) === submitted) threadDrafts.delete(threadId);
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
      return threadDrafts.get(threadId)?.text ?? "";
    },
    setDraft(threadId, body) {
      const prev = threadDrafts.get(threadId);
      if ((prev?.text ?? "") === body) return;
      threadDrafts.set(threadId, { text: body, rev: (prev?.rev ?? 0) + 1 });
      changed();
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
  };
}

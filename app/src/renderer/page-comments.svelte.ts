// One Page's comment threads as its editor and Comments panel show them: what has focus, whether the panel is open
// and on which tab, and why the last action failed. Loads land in call order, and focus follows the threads as they
// reload and the Account's right to comment, so a vanished thread or a withdrawn right never lingers on screen.
import { createSubscriber } from "svelte/reactivity";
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
  /** Why the last action failed, until the next action or change of focus. */
  readonly actionError: string | undefined;
  /** Loads the threads again; a load that ends after a newer one began is dropped. */
  reload(): Promise<void>;
  /** Withdrawing the right to comment ends a comment being written. */
  setCanComment(canComment: boolean): void;
  startComposing(from: number, to: number, anchor: CommentAnchor): void;
  openThread(threadId: string, via: "highlight" | "panel"): void;
  closeFocus(): void;
  togglePanel(): void;
  setTab(tab: CommentsTab): void;
  /** Opens a thread on the span being commented and focuses it; false, with `actionError` set, when it failed. */
  create(body: string): Promise<boolean>;
  /** False, with `actionError` set, when the reply failed. */
  reply(threadId: string, body: string): Promise<boolean>;
  /** The unsent reply text kept for `threadId` across layout switches (drawer <-> margin). */
  draftOf(threadId: string): string;
  setDraft(threadId: string, body: string): void;
  setStatus(threadId: string, status: CommentStatus): Promise<void>;
};

const idle: CommentFocus = { kind: "idle" };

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
  let actionError: string | undefined;
  const drafts: Record<string, string> = {};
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

  function focusOn(next: CommentFocus): void {
    focus = next;
    actionError = undefined;
    changed();
  }

  function setThreads(next: readonly CommentThreadSummary[]): void {
    threads = next;
    for (const threadId of Object.keys(drafts)) {
      if (!hasThread(threadId)) delete drafts[threadId];
    }
    if (focus.kind === "thread") {
      const { threadId } = focus;
      const current = threads.find((each) => each.id === threadId);
      if (current === undefined || (panelOpen && current.status !== tab)) focus = idle;
    }
    changed();
  }

  const hasThread = (threadId: string): boolean => threads.some((thread) => thread.id === threadId);

  async function reload(): Promise<void> {
    const load = ++loads;
    try {
      const next = await comments.list(accountId, spaceId, noteId);
      if (load === loads) setThreads(next);
    } catch (error) {
      if (load === loads) options.onerror(error);
    }
  }

  // Runs an action, keeping its failure to show beside the control that started it.
  async function attempt(action: () => Promise<void>): Promise<boolean> {
    actionError = undefined;
    changed();
    try {
      await action();
      return true;
    } catch (error) {
      actionError = error instanceof Error ? error.message : String(error);
      changed();
      return false;
    } finally {
      void reload();
    }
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
    get actionError() {
      subscribe();
      return actionError;
    },
    reload,
    setCanComment(next) {
      if (next === canComment) return;
      canComment = next;
      if (!canComment && focus.kind === "composing") focus = idle;
      changed();
    },
    startComposing(from, to, anchor) {
      if (canComment) focusOn({ kind: "composing", from, to, anchor });
    },
    openThread(threadId, via) {
      const thread = threads.find((each) => each.id === threadId);
      if (thread === undefined) return;
      // The panel shows the thread wherever it was opened from.
      tab = thread.status;
      focusOn({ kind: "thread", threadId, via });
    },
    closeFocus() {
      focusOn(idle);
    },
    togglePanel() {
      panelOpen = !panelOpen;
      if (!panelOpen && focus.kind === "thread") {
        focus = idle;
        actionError = undefined;
      }
      changed();
    },
    setTab(next) {
      tab = next;
      if (focus.kind === "thread") {
        const { threadId } = focus;
        const current = threads.find((each) => each.id === threadId);
        if (current === undefined || current.status !== next) {
          focus = idle;
          actionError = undefined;
        }
      }
      changed();
    },
    async create(body) {
      const draft = focus;
      if (draft.kind !== "composing" || !canComment) return false;
      return attempt(async () => {
        const created = await comments.create(accountId, spaceId, noteId, draft.anchor, body);
        if (!hasThread(created.id)) setThreads([...threads, created]);
        if (focus === draft) {
          tab = "open";
          focusOn({ kind: "thread", threadId: created.id, via: "highlight" });
        }
      });
    },
    async reply(threadId, body) {
      if (!canComment) return false;
      const sent = await attempt(() => comments.reply(accountId, spaceId, noteId, threadId, body));
      if (sent) delete drafts[threadId];
      return sent;
    },
    draftOf(threadId) {
      return Object.hasOwn(drafts, threadId) ? (drafts[threadId] ?? "") : "";
    },
    setDraft(threadId, body) {
      if (body === "") delete drafts[threadId];
      else drafts[threadId] = body;
    },
    async setStatus(threadId, status) {
      await attempt(() => comments.setStatus(accountId, spaceId, noteId, threadId, status));
    },
  };
}

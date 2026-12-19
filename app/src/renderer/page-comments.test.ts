import { describe, expect, it, vi } from "vitest";
import type { CommentAnchor, CommentsBridge, CommentStatus, CommentThreadSummary } from "../bridge";
import { createPageComments } from "./page-comments.svelte";

const page = { accountId: "a1", spaceId: "s1", noteId: "n1" };
const anchor: CommentAnchor = { fromRel: "AQ==", toRel: "Ag==", prefix: "", quote: "words", suffix: "" };
const author = { userId: "u1", username: "ada", displayName: "Ada" };

function thread(id: string, status: CommentStatus = "open"): CommentThreadSummary {
  const replies = [
    { id: `${id}-1`, author, body: `About ${id}`, createdAt: 1, editedAt: null, pending: false, mine: true },
  ];
  return { id, creator: author, anchor, status, createdAt: 1, replies, canResolve: true };
}

function bridge(listed: CommentThreadSummary[] = []) {
  return {
    list: vi.fn<CommentsBridge["list"]>().mockResolvedValue(listed),
    create: vi.fn<CommentsBridge["create"]>().mockResolvedValue(thread("new")),
    reply: vi.fn<CommentsBridge["reply"]>().mockResolvedValue(undefined),
    setStatus: vi.fn<CommentsBridge["setStatus"]>().mockResolvedValue(undefined),
    edit: vi.fn<CommentsBridge["edit"]>().mockResolvedValue(undefined),
    delete: vi.fn<CommentsBridge["delete"]>().mockResolvedValue(undefined),
  };
}

function controller(comments: CommentsBridge, canComment = true) {
  const onerror = vi.fn();
  return { comments: createPageComments(comments, page, { canComment, onerror }), onerror };
}

describe("createPageComments", () => {
  it("keeps the newest load when an older one ends after it", async () => {
    const older = Promise.withResolvers<CommentThreadSummary[]>();
    const newer = Promise.withResolvers<CommentThreadSummary[]>();
    const api = bridge();
    api.list.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const { comments } = controller(api);

    const first = comments.reload();
    const second = comments.reload();
    newer.resolve([thread("t1"), thread("t2")]);
    await second;
    older.resolve([thread("t1")]);
    await first;
    expect(comments.threads.map((each) => each.id)).toEqual(["t1", "t2"]);
    expect(api.list).toHaveBeenCalledWith("a1", "s1", "n1");
  });

  it("reports a failed load and keeps the threads it had", async () => {
    const api = bridge([thread("t1")]);
    const { comments, onerror } = controller(api);
    await comments.reload();
    api.list.mockRejectedValueOnce(new Error("Space is locked."));
    await comments.reload();
    expect(onerror).toHaveBeenCalledWith(new Error("Space is locked."));
    expect(comments.threads).toHaveLength(1);
  });

  it("drops loads once closed, while a reply already sent still finishes", async () => {
    const failing = Promise.withResolvers<CommentThreadSummary[]>();
    const sending = Promise.withResolvers<void>();
    const api = bridge([thread("t1")]);
    const { comments, onerror } = controller(api);
    await comments.reload();
    api.list.mockReturnValueOnce(failing.promise);
    api.reply.mockReturnValueOnce(sending.promise);
    const loading = comments.reload();
    const replying = comments.reply("t1", "Hi");
    comments.close();
    failing.reject(new Error("Space is locked."));
    await loading;
    sending.resolve();
    expect(await replying).toBe(true);
    expect(api.reply).toHaveBeenCalledTimes(1);
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(onerror).not.toHaveBeenCalled();
  });

  it("opens a thread on the span being commented, then focuses it on the Open tab", async () => {
    const api = bridge();
    const { comments } = controller(api);
    comments.setTab("resolved");
    comments.startComposing(anchor);
    expect(comments.focus).toEqual({ kind: "composing", anchor });

    api.list.mockResolvedValue([thread("new")]);
    expect(await comments.create("Nice")).toBe(true);
    expect(api.create).toHaveBeenCalledWith("a1", "s1", "n1", anchor, "Nice");
    expect(comments.tab).toBe("open");
    expect(comments.focus).toEqual({ kind: "thread", threadId: "new", via: "highlight" });
    expect(comments.threads.map((each) => each.id)).toEqual(["new"]);
  });

  it("replies to, resolves, and reopens a thread, loading the threads again after each", async () => {
    const api = bridge([thread("t1")]);
    const { comments } = controller(api);
    await comments.reload();
    expect(await comments.reply("t1", "Agreed")).toBe(true);
    await comments.setStatus("t1", "resolved");
    await comments.setStatus("t1", "open");
    expect(api.reply).toHaveBeenCalledWith("a1", "s1", "n1", "t1", "Agreed");
    expect(api.setStatus.mock.calls).toEqual([
      ["a1", "s1", "n1", "t1", "resolved"],
      ["a1", "s1", "n1", "t1", "open"],
    ]);
    expect(api.list).toHaveBeenCalledTimes(4);
  });

  it("edits a comment, keeping a failure on the thread until the next try", async () => {
    const api = bridge([thread("t1")]);
    const { comments } = controller(api);
    await comments.reload();
    comments.openThread("t1", "highlight");
    api.edit.mockRejectedValueOnce(new Error("No permission"));
    expect(await comments.editComment("t1", "t1-1", "Better")).toBe(false);
    expect(comments.actionError).toBe("No permission");
    expect(await comments.editComment("t1", "t1-1", "Better")).toBe(true);
    expect(comments.actionError).toBeUndefined();
    expect(api.edit).toHaveBeenLastCalledWith("a1", "s1", "n1", "t1", "t1-1", "Better");
  });

  it("deletes a comment, drops focus once its thread is gone, and keeps a failure on the thread", async () => {
    const api = bridge([thread("t1")]);
    const { comments } = controller(api);
    await comments.reload();
    comments.openThread("t1", "highlight");

    api.delete.mockRejectedValueOnce(new Error("No permission"));
    await comments.deleteComment("t1", "t1-1");
    expect(comments.actionError).toBe("No permission");

    api.list.mockResolvedValue([]);
    await comments.deleteComment("t1", "t1-1");
    await vi.waitFor(() => expect(comments.focus).toEqual({ kind: "idle" }));
    expect(api.delete).toHaveBeenLastCalledWith("a1", "s1", "n1", "t1", "t1-1");
    expect(comments.threads).toEqual([]);
  });

  it("shows an opened thread on its tab and clears focus on tab switch, resolve, or panel close", async () => {
    const api = bridge([thread("t1"), thread("done", "resolved")]);
    const { comments } = controller(api);
    await comments.reload();
    comments.togglePanel();
    comments.openThread("done", "panel");
    expect(comments).toMatchObject({ panelOpen: true, tab: "resolved" });
    expect(comments.focus).toEqual({ kind: "thread", threadId: "done", via: "panel" });
    comments.openThread("missing", "highlight");
    expect(comments.focus).toMatchObject({ threadId: "done" });

    // Switching tabs clears focus on a thread not on the new tab.
    comments.setTab("open");
    expect(comments.tab).toBe("open");
    expect(comments.focus).toEqual({ kind: "idle" });

    // Resolving an active thread while the panel is open clears focus so no stale resolved highlight lingers.
    comments.openThread("t1", "panel");
    api.list.mockResolvedValue([thread("t1", "resolved"), thread("done", "resolved")]);
    await comments.setStatus("t1", "resolved");
    expect(comments.focus).toEqual({ kind: "idle" });

    // Closing the panel clears thread focus so a floating popover never pops open behind it.
    comments.openThread("done", "panel");
    comments.togglePanel();
    expect(comments.panelOpen).toBe(false);
    expect(comments.focus).toEqual({ kind: "idle" });
  });

  it("keeps reply drafts across remounts, refuses a second send or an edit while sending, then clears", async () => {
    const pending = Promise.withResolvers<void>();
    const api = bridge([thread("t1")]);
    api.reply.mockReturnValueOnce(pending.promise);
    const { comments } = controller(api);
    await comments.reload();

    comments.setDraft("t1", "Unsent reply");
    expect(comments.draftOf("t1")).toBe("Unsent reply");
    const first = comments.reply("t1", "Unsent reply");
    expect(comments.isReplying("t1")).toBe(true);
    // A second send while in flight (e.g. after drawer <-> margin remount) is refused.
    expect(await comments.reply("t1", "Unsent reply")).toBe(false);
    expect(api.reply).toHaveBeenCalledTimes(1);
    pending.resolve();
    expect(await first).toBe(true);
    expect(comments.isReplying("t1")).toBe(false);
    expect(comments.draftOf("t1")).toBe("");

    // The draft is fixed while its reply is in flight, so the reply that lands is the text it clears.
    const secondPending = Promise.withResolvers<void>();
    api.reply.mockReturnValueOnce(secondPending.promise);
    comments.setDraft("t1", "Part one");
    const second = comments.reply("t1", "Part one");
    comments.setDraft("t1", "Part one + more");
    expect(comments.draftOf("t1")).toBe("Part one");
    secondPending.resolve();
    expect(await second).toBe(true);
    expect(comments.draftOf("t1")).toBe("");

    api.list.mockResolvedValue([]);
    await comments.reload();
    expect(comments.draftOf("t1")).toBe("");
  });

  it("protects a non-empty compose draft from highlight clicks and new selections until discarded", async () => {
    const api = bridge([thread("t1")]);
    const { comments } = controller(api);
    await comments.reload();

    expect(comments.startComposing(anchor)).toBe(true);
    comments.setComposeDraft("Important draft");
    const otherAnchor = { ...anchor, quote: "other" };
    expect(comments.startComposing(otherAnchor)).toBe(false);
    comments.openThread("t1", "highlight");
    expect(comments.focus).toEqual({ kind: "composing", anchor });
    expect(comments.composeDraft).toBe("Important draft");

    comments.closeFocus();
    expect(comments.focus).toEqual({ kind: "idle" });
    expect(comments.composeDraft).toBe("");
    comments.openThread("t1", "highlight");
    expect(comments.focus).toEqual({ kind: "thread", threadId: "t1", via: "highlight" });
  });

  it("fixes a new comment's text while it is sent, then opens its thread", async () => {
    const pending = Promise.withResolvers<CommentThreadSummary>();
    const api = bridge([thread("new")]);
    api.create.mockReturnValueOnce(pending.promise);
    const { comments } = controller(api);
    comments.startComposing(anchor);
    comments.setComposeDraft("Hello");
    const sending = comments.create("Hello");
    expect(comments.creating).toBe(true);
    comments.setComposeDraft("Hello there");
    expect(comments.composeDraft).toBe("Hello");
    pending.resolve(thread("new"));
    expect(await sending).toBe(true);
    expect(comments.focus).toEqual({ kind: "thread", threadId: "new", via: "highlight" });
    expect(comments.composeDraft).toBe("");
  });

  it("reports a failed action on a thread even when another action on it settles first", async () => {
    const reply = Promise.withResolvers<void>();
    const edit = Promise.withResolvers<void>();
    const api = bridge([thread("t1")]);
    api.reply.mockReturnValueOnce(reply.promise);
    api.edit.mockReturnValueOnce(edit.promise);
    const { comments } = controller(api);
    await comments.reload();
    comments.openThread("t1", "panel");

    const replying = comments.reply("t1", "Hi");
    const resolving = comments.setStatus("t1", "resolved");
    await resolving;
    reply.reject(new Error("Offline"));
    expect(await replying).toBe(false);
    expect(comments.actionError).toBe("Offline");

    const editing = comments.editComment("t1", "t1-1", "Better");
    expect(await comments.reply("t1", "Again")).toBe(true);
    edit.reject(new Error("No permission"));
    expect(await editing).toBe(false);
    expect(comments.actionError).toBe("No permission");
  });

  it("lets go of a thread that is gone once the threads load again", async () => {
    const api = bridge([thread("t1"), thread("t2")]);
    const { comments } = controller(api);
    await comments.reload();
    comments.openThread("t2", "highlight");
    api.list.mockResolvedValue([thread("t1")]);
    await comments.reload();
    expect(comments.focus).toEqual({ kind: "idle" });
  });

  it("ends a comment being written once the right to comment is withdrawn, and starts none without it", () => {
    const { comments } = controller(bridge());
    comments.startComposing(anchor);
    comments.setCanComment(false);
    expect(comments.focus).toEqual({ kind: "idle" });
    comments.startComposing(anchor);
    expect(comments.focus).toEqual({ kind: "idle" });
    expect(comments.canComment).toBe(false);
  });

  it("keeps a failed comment's draft focused with the reason, until the next action", async () => {
    const api = bridge();
    api.create.mockRejectedValueOnce(new Error("You were removed from this space."));
    const { comments } = controller(api);
    comments.startComposing(anchor);
    expect(await comments.create("Hello")).toBe(false);
    expect(comments.actionError).toBe("You were removed from this space.");
    expect(comments.focus.kind).toBe("composing");

    expect(await comments.create("Hello")).toBe(true);
    expect(comments.actionError).toBeUndefined();
  });

  it("shows a thread's failure whenever it has focus, until that thread's next action", async () => {
    const api = bridge([thread("t1")]);
    api.reply.mockRejectedValueOnce(new Error("Offline"));
    const { comments } = controller(api);
    await comments.reload();
    comments.openThread("t1", "panel");
    expect(await comments.reply("t1", "Hi")).toBe(false);
    expect(comments.actionError).toBe("Offline");
    comments.closeFocus();
    expect(comments.actionError).toBeUndefined();
    comments.openThread("t1", "panel");
    expect(comments.actionError).toBe("Offline");
    expect(await comments.reply("t1", "Hi")).toBe(true);
    expect(comments.actionError).toBeUndefined();
  });

  it("keeps a failed reply's error with its own thread when focus has moved", async () => {
    const api = bridge([thread("t1"), thread("t2")]);
    let rejectReply: (error: Error) => void = () => undefined;
    api.reply.mockReturnValueOnce(new Promise((_, reject) => (rejectReply = reject)));
    const { comments } = controller(api);
    await comments.reload();
    comments.openThread("t1", "panel");
    const sending = comments.reply("t1", "Hi");
    comments.openThread("t2", "panel");
    rejectReply(new Error("Offline"));
    expect(await sending).toBe(false);
    expect(comments.actionError).toBeUndefined();
    comments.openThread("t1", "panel");
    expect(comments.actionError).toBe("Offline");
    expect(comments.draftOf("t1")).toBe("");
  });

  it("refuses to write without the right to comment", async () => {
    const api = bridge([thread("t1")]);
    const { comments } = controller(api, false);
    expect(await comments.create("Hi")).toBe(false);
    expect(await comments.reply("t1", "Hi")).toBe(false);
    expect(api.create).not.toHaveBeenCalled();
    expect(api.reply).not.toHaveBeenCalled();
  });
});

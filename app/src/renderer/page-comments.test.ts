import { describe, expect, it, vi } from "vitest";
import type { CommentAnchor, CommentsBridge, CommentStatus, CommentThreadSummary } from "../bridge";
import { createPageComments } from "./page-comments.svelte";

const page = { accountId: "a1", spaceId: "s1", noteId: "n1" };
const anchor: CommentAnchor = { fromRel: "AQ==", toRel: "Ag==", prefix: "", quote: "words", suffix: "" };
const author = { userId: "u1", username: "ada", displayName: "Ada" };

function thread(id: string, status: CommentStatus = "open"): CommentThreadSummary {
  const replies = [{ id: `${id}-1`, author, body: `About ${id}`, createdAt: 1, pending: false }];
  return { id, creator: author, anchor, status, createdAt: 1, replies, canResolve: true };
}

function bridge(listed: CommentThreadSummary[] = []) {
  return {
    list: vi.fn<CommentsBridge["list"]>().mockResolvedValue(listed),
    create: vi.fn<CommentsBridge["create"]>().mockResolvedValue(thread("new")),
    reply: vi.fn<CommentsBridge["reply"]>().mockResolvedValue(undefined),
    setStatus: vi.fn<CommentsBridge["setStatus"]>().mockResolvedValue(undefined),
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

  it("opens a thread on the span being commented, then focuses it on the Open tab", async () => {
    const api = bridge();
    const { comments } = controller(api);
    comments.setTab("resolved");
    comments.startComposing(3, 8, anchor);
    expect(comments.focus).toEqual({ kind: "composing", from: 3, to: 8, anchor });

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

  it("keeps per-thread reply drafts across remounts and clears them once sent or gone", async () => {
    const api = bridge([thread("t1")]);
    const { comments } = controller(api);
    await comments.reload();
    comments.setDraft("t1", "Unsent reply");
    expect(comments.draftOf("t1")).toBe("Unsent reply");
    expect(await comments.reply("t1", "Unsent reply")).toBe(true);
    expect(comments.draftOf("t1")).toBe("");

    comments.setDraft("t1", "Stale draft");
    api.list.mockResolvedValue([]);
    await comments.reload();
    expect(comments.draftOf("t1")).toBe("");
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
    comments.startComposing(1, 4, anchor);
    comments.setCanComment(false);
    expect(comments.focus).toEqual({ kind: "idle" });
    comments.startComposing(1, 4, anchor);
    expect(comments.focus).toEqual({ kind: "idle" });
    expect(comments.canComment).toBe(false);
  });

  it("keeps a failed comment's draft focused with the reason, until the next action", async () => {
    const api = bridge();
    api.create.mockRejectedValueOnce(new Error("You were removed from this space."));
    const { comments } = controller(api);
    comments.startComposing(1, 4, anchor);
    expect(await comments.create("Hello")).toBe(false);
    expect(comments.actionError).toBe("You were removed from this space.");
    expect(comments.focus.kind).toBe("composing");

    expect(await comments.create("Hello")).toBe(true);
    expect(comments.actionError).toBeUndefined();
  });

  it("clears an action's error when focus moves", async () => {
    const api = bridge([thread("t1")]);
    api.reply.mockRejectedValueOnce(new Error("Offline"));
    const { comments } = controller(api);
    await comments.reload();
    expect(await comments.reply("t1", "Hi")).toBe(false);
    expect(comments.actionError).toBe("Offline");
    comments.closeFocus();
    expect(comments.actionError).toBeUndefined();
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

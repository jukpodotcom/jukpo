import { describe, expect, it } from "vitest";
import { decodeUtf8, encodeBase64, encodeUtf8 } from "./bytes";
import {
  canResolveCommentThread,
  decodeCommentPayload,
  encodeCommentPayload,
  isCommentAnchor,
  isCommentStatus,
  maxAnchorContextLength,
  maxAnchorQuoteLength,
  maxAnchorRelBase64Length,
  maxCommentBodyLength,
  normalizeCommentBody,
  replayComments,
  type CommentAnchor,
  type CommentEventPayload,
  type CommentEventRecord,
} from "./comments";
import type { SpaceRole } from "./membership";

const threadId = "0b6c3f9e-2f0a-4c1e-9d6b-3a2f1e0d9c8b";
const otherThread = "1c7d4a0f-3a1b-4d2f-8e7c-4b3a2f1e0d9c";
const users = { owner: "owner", editor: "editor", reader: "reader", other: "other-reader" };

const anchor: CommentAnchor = {
  fromRel: encodeBase64(Uint8Array.of(1, 2, 3)),
  toRel: encodeBase64(Uint8Array.of(4, 5, 6)),
  prefix: "before ",
  quote: "the words",
  suffix: " after",
};

const json = (value: unknown): Uint8Array => encodeUtf8(JSON.stringify(value));

describe("comment payload codec", () => {
  it.each<CommentEventPayload>([
    { op: "create", threadId, anchor, body: "Looks off" },
    { op: "reply", threadId, body: "Agreed" },
    { op: "resolve", threadId },
    { op: "reopen", threadId },
  ])("round-trips $op payloads", (payload) => {
    expect(decodeCommentPayload(encodeCommentPayload(payload))).toEqual(payload);
  });

  it("stores the body trimmed and only the payload's own fields", () => {
    const extra = { ...anchor, color: "red" };
    expect(() => encodeCommentPayload({ op: "create", threadId, anchor: extra, body: "x" })).toThrow(RangeError);
    const encoded = encodeCommentPayload({ op: "reply", threadId, body: "  hi there \n" });
    expect(JSON.parse(decodeUtf8(encoded) ?? "")).toEqual({ v: 1, op: "reply", threadId, body: "hi there" });
  });

  it.each<[string, CommentEventPayload]>([
    ["a non-UUID thread", { op: "resolve", threadId: "thread-1" }],
    ["an uppercase thread", { op: "reopen", threadId: threadId.toUpperCase() }],
    ["a blank body", { op: "reply", threadId, body: "   " }],
    ["a NUL in the body", { op: "reply", threadId, body: "a\0b" }],
    ["a body too long", { op: "reply", threadId, body: "x".repeat(maxCommentBodyLength + 1) }],
    ["an empty relative position", { op: "create", threadId, anchor: { ...anchor, fromRel: "" }, body: "x" }],
    ["a lone surrogate", { op: "reply", threadId, body: "\ud800" }],
  ])("refuses to encode %s", (_, payload) => {
    expect(() => encodeCommentPayload(payload)).toThrow(RangeError);
  });

  it.each<[string, unknown]>([
    ["another version", { v: 2, op: "resolve", threadId }],
    ["a missing version", { op: "resolve", threadId }],
    ["an unknown op", { v: 1, op: "delete", threadId }],
    ["an extra key", { v: 1, op: "resolve", threadId, body: "x" }],
    ["a missing body", { v: 1, op: "reply", threadId }],
    ["a missing anchor", { v: 1, op: "create", threadId, body: "x" }],
    ["a non-UUID thread", { v: 1, op: "resolve", threadId: "x" }],
    ["an untrimmed body", { v: 1, op: "reply", threadId, body: " x" }],
    ["a NUL in the body", { v: 1, op: "reply", threadId, body: "a\u0000b" }],
    ["a body too long", { v: 1, op: "reply", threadId, body: "x".repeat(maxCommentBodyLength + 1) }],
    ["a non-string body", { v: 1, op: "reply", threadId, body: 7 }],
    ["a lone surrogate in the body", { v: 1, op: "reply", threadId, body: "\ud800" }],
    ["an array", [1, "resolve"]],
    ["null", null],
  ])("decodes %s as undefined", (_, value) => {
    expect(decodeCommentPayload(json(value))).toBeUndefined();
  });

  it("decodes malformed UTF-8 or JSON as undefined", () => {
    expect(decodeCommentPayload(Uint8Array.of(0xff, 0xfe))).toBeUndefined();
    expect(decodeCommentPayload(encodeUtf8("{"))).toBeUndefined();
    expect(decodeCommentPayload(new Uint8Array())).toBeUndefined();
  });
});

describe("comment anchors, bodies, and statuses", () => {
  it("accepts a well-formed anchor, with empty context and quote", () => {
    expect(isCommentAnchor(anchor)).toBe(true);
    expect(isCommentAnchor({ ...anchor, prefix: "", quote: "", suffix: "" })).toBe(true);
    const longest = encodeBase64(new Uint8Array((maxAnchorRelBase64Length / 4) * 3));
    expect(isCommentAnchor({ ...anchor, fromRel: longest })).toBe(true);
  });

  it.each<[string, unknown]>([
    ["an extra key", { ...anchor, extra: 1 }],
    ["a missing key", { fromRel: anchor.fromRel, toRel: anchor.toRel, prefix: "", quote: "" }],
    ["an empty relative position", { ...anchor, toRel: "" }],
    ["non-base64", { ...anchor, fromRel: "not base64!" }],
    ["non-canonical base64", { ...anchor, fromRel: "AQ" }],
    ["a relative position too long", { ...anchor, toRel: "A".repeat(maxAnchorRelBase64Length + 4) }],
    ["a quote too long", { ...anchor, quote: "x".repeat(maxAnchorQuoteLength + 1) }],
    ["a prefix too long", { ...anchor, prefix: "x".repeat(maxAnchorContextLength + 1) }],
    ["a suffix too long", { ...anchor, suffix: "x".repeat(maxAnchorContextLength + 1) }],
    ["a NUL in the quote", { ...anchor, quote: "a\0b" }],
    ["a NUL in the suffix", { ...anchor, suffix: "\0" }],
    ["a lone surrogate in the prefix", { ...anchor, prefix: "\udc00" }],
    ["a non-string quote", { ...anchor, quote: 1 }],
    ["null", null],
  ])("refuses an anchor with %s", (_, value) => {
    expect(isCommentAnchor(value)).toBe(false);
  });

  it("normalizes bodies and recognizes statuses", () => {
    expect(normalizeCommentBody("  hello \n")).toBe("hello");
    expect(normalizeCommentBody("x".repeat(maxCommentBodyLength))).toHaveLength(maxCommentBodyLength);
    expect(normalizeCommentBody("")).toBeUndefined();
    expect(isCommentStatus("open")).toBe(true);
    expect(isCommentStatus("resolved")).toBe(true);
    expect(isCommentStatus("closed")).toBe(false);
  });

  it("lets the Owner, Editors, and a thread's creator resolve it", () => {
    expect(canResolveCommentThread(users.owner, "owner", users.reader)).toBe(true);
    expect(canResolveCommentThread(users.editor, "editor", users.reader)).toBe(true);
    expect(canResolveCommentThread(users.reader, "reader", users.reader)).toBe(true);
    expect(canResolveCommentThread(users.other, "reader", users.reader)).toBe(false);
  });
});

describe("replayComments", () => {
  let sequence = 0;
  /** An event filed at `number`, or pending at `localSeq` when `number` is null. */
  const event = (
    number: number | null,
    author: string,
    authorRole: SpaceRole,
    payload: CommentEventPayload,
    id = `event-${String(++sequence).padStart(3, "0")}`,
  ): CommentEventRecord => ({
    id,
    number,
    localSeq: number === null ? sequence : 0,
    at: sequence * 10,
    author,
    authorRole,
    payload,
  });
  const create = (thread: string, body: string): CommentEventPayload => ({
    op: "create",
    threadId: thread,
    anchor,
    body,
  });
  const reply = (thread: string, body: string): CommentEventPayload => ({ op: "reply", threadId: thread, body });
  const resolve: CommentEventPayload = { op: "resolve", threadId };
  const reopen: CommentEventPayload = { op: "reopen", threadId };

  it("opens a thread with its first comment and appends replies in log order, pending ones last", () => {
    const opened = event(3, users.reader, "reader", create(threadId, "First"));
    const pending = event(null, users.owner, "owner", reply(threadId, "Pending"));
    const second = event(5, users.editor, "editor", reply(threadId, "Second"));
    const first = event(4, users.owner, "owner", reply(threadId, "Filed"));
    const threads = replayComments([pending, second, opened, first]);
    expect(threads).toEqual([
      {
        id: threadId,
        creator: users.reader,
        anchor,
        status: "open",
        createdAt: opened.at,
        replies: [
          { id: opened.id, author: users.reader, body: "First", createdAt: opened.at, pending: false },
          { id: first.id, author: users.owner, body: "Filed", createdAt: first.at, pending: false },
          { id: second.id, author: users.editor, body: "Second", createdAt: second.at, pending: false },
          { id: pending.id, author: users.owner, body: "Pending", createdAt: pending.at, pending: true },
        ],
      },
    ]);
  });

  it("orders pending events by localSeq and breaks ties by ID, the same whatever order they arrive in", () => {
    const events = [
      event(1, users.owner, "owner", create(threadId, "Open")),
      { ...event(null, users.owner, "owner", reply(threadId, "b"), "b"), localSeq: 7 },
      { ...event(null, users.owner, "owner", reply(threadId, "a"), "a"), localSeq: 7 },
      { ...event(null, users.owner, "owner", reply(threadId, "c"), "c"), localSeq: 2 },
    ];
    const bodies = (threads: ReturnType<typeof replayComments>) => threads[0]?.replies.map((r) => r.body);
    expect(bodies(replayComments(events))).toEqual(["Open", "c", "a", "b"]);
    expect(replayComments([...events].reverse())).toEqual(replayComments(events));
  });

  it("applies each event once, the filed copy first", () => {
    const opened = event(1, users.owner, "owner", create(threadId, "Open"));
    const filed = event(2, users.editor, "editor", reply(threadId, "Once"), "same");
    const stale = { ...filed, number: null, localSeq: 1 };
    const replies = replayComments([stale, opened, filed, filed])[0]?.replies;
    expect(replies?.map((r) => [r.body, r.pending])).toEqual([
      ["Open", false],
      ["Once", false],
    ]);
  });

  it("keeps the first create of a thread and ignores events for unknown threads", () => {
    const threads = replayComments([
      event(1, users.editor, "editor", create(threadId, "First")),
      event(2, users.owner, "owner", { op: "create", threadId, anchor: { ...anchor, quote: "else" }, body: "Second" }),
      event(3, users.owner, "owner", reply(otherThread, "Lost")),
      event(4, users.owner, "owner", { op: "resolve", threadId: otherThread }),
      event(5, users.reader, "reader", create(otherThread, "Later")),
    ]);
    expect(threads.map((thread) => [thread.id, thread.creator, thread.anchor.quote, thread.replies.length])).toEqual([
      [threadId, users.editor, "the words", 1],
      [otherThread, users.reader, "the words", 1],
    ]);
  });

  it("lets the Owner, Editors, and the creator resolve and reopen, and ignores any other Reader", () => {
    const opened = event(1, users.reader, "reader", create(threadId, "Mine"));
    const status = (...later: CommentEventRecord[]) => replayComments([opened, ...later])[0]?.status;
    expect(status(event(2, users.reader, "reader", resolve))).toBe("resolved");
    expect(status(event(2, users.reader, "reader", resolve), event(3, users.reader, "reader", reopen))).toBe("open");
    expect(status(event(2, users.editor, "editor", resolve))).toBe("resolved");
    expect(status(event(2, users.owner, "owner", resolve))).toBe("resolved");
    expect(status(event(2, users.other, "reader", resolve))).toBe("open");
    expect(status(event(2, users.owner, "owner", resolve), event(3, users.other, "reader", reopen))).toBe("resolved");
  });

  it("judges a reopen by its author's role where it sits in the log, ignoring a demoted Editor's", () => {
    const opened = event(1, users.owner, "owner", create(threadId, "Owner's"));
    const asEditor = event(2, users.editor, "editor", resolve);
    const demoted = event(4, users.editor, "reader", reopen);
    expect(replayComments([opened, asEditor, demoted])[0]?.status).toBe("resolved");
  });
});

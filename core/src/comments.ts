// A Page's comment threads as an event log beside its body, never in it: the payload each signed `comment` record
// seals, its strict versioned codec, and the replay that folds a Page's events into the same threads on every Device.
import { decodeBase64, decodeUtf8, encodeUtf8 } from "./bytes";
import type { SpaceRole } from "./membership";
import { hasExactKeys, isPlainObject, isUuid } from "./protocol";

export const maxCommentBodyLength = 10_000;
export const maxAnchorRelBase64Length = 16_384;
export const maxAnchorQuoteLength = 2_000;
export const maxAnchorContextLength = 200;
/** Maximum sealed byte length of one signed `comment` record (N5), well above the largest valid v1 payload. */
export const maxCommentRecordBytes = 128 * 1024;

export type CommentStatus = "open" | "resolved";

/**
 * Where a thread points in the Page body: Yjs relative positions (base64) for the commented span, and its text with
 * a little context either side, so the span can still be found or shown once the body around it changes.
 */
export type CommentAnchor = { fromRel: string; toRel: string; prefix: string; quote: string; suffix: string };

export type CommentEventPayload =
  | { op: "create"; threadId: string; anchor: CommentAnchor; body: string }
  | { op: "reply"; threadId: string; body: string }
  | { op: "resolve"; threadId: string }
  | { op: "reopen"; threadId: string }
  /** Replaces one comment's text. */
  | { op: "edit"; threadId: string; commentId: string; body: string }
  /** Deletes one comment; deleting the comment that opened a thread deletes the whole thread. */
  | { op: "delete"; threadId: string; commentId: string };

/**
 * One comment event as a Device holds it: `number` is its Space log number once the Server filed it, or null while
 * it waits to be sent in `localSeq` order; `authorRole` is the role the verified log gave its author there.
 */
export type CommentEventRecord = {
  id: string;
  number: number | null;
  localSeq: number;
  at: number;
  author: string;
  authorRole: SpaceRole;
  payload: CommentEventPayload;
};

/** One comment; `editedAt` is when its text last changed, or null if never. */
export type CommentReply = {
  id: string;
  author: string;
  body: string;
  createdAt: number;
  editedAt: number | null;
  pending: boolean;
};

/** A thread as replayed: its first reply is the comment that opened it. */
export type CommentThread = {
  id: string;
  creator: string;
  anchor: CommentAnchor;
  status: CommentStatus;
  createdAt: number;
  replies: readonly CommentReply[];
};

const payloadVersion = 1;
const anchorKeys = ["fromRel", "toRel", "prefix", "quote", "suffix"] as const;
const headKeys = ["v", "op", "threadId"] as const;

export const isCommentStatus = (value: unknown): value is CommentStatus => value === "open" || value === "resolved";

export function isCommentAnchor(value: unknown): value is CommentAnchor {
  if (!hasExactKeys(value, anchorKeys)) return false;
  return (
    isRelativePosition(Reflect.get(value, "fromRel")) &&
    isRelativePosition(Reflect.get(value, "toRel")) &&
    isPlainText(Reflect.get(value, "prefix"), maxAnchorContextLength) &&
    isPlainText(Reflect.get(value, "quote"), maxAnchorQuoteLength) &&
    isPlainText(Reflect.get(value, "suffix"), maxAnchorContextLength)
  );
}

/** The comment text as stored: trimmed, or undefined when that leaves it blank or too long, or it is not plain text. */
export function normalizeCommentBody(body: string): string | undefined {
  const trimmed = body.trim();
  return trimmed.length > 0 && isPlainText(trimmed, maxCommentBodyLength) ? trimmed : undefined;
}

/** Any Member may resolve or reopen their own thread; the Owner and Editors may resolve or reopen any thread. */
export function canResolveCommentThread(userId: string, role: SpaceRole, creatorId: string): boolean {
  return role === "owner" || role === "editor" || userId === creatorId;
}

/** Only a comment's author may edit or delete it, whatever their role, so nobody puts words in anyone's mouth. */
export function canChangeComment(userId: string, authorId: string): boolean {
  return userId === authorId;
}

/** Encodes `payload` with its body trimmed; throws a RangeError on a bad thread ID, anchor, or body. */
export function encodeCommentPayload(payload: CommentEventPayload): Uint8Array {
  const json = payloadToJson(payload);
  if (json === undefined) throw new RangeError(`Invalid ${payload.op} comment payload`);
  return encodeUtf8(JSON.stringify(json));
}

/** Decodes a payload `encodeCommentPayload` wrote; undefined for anything else, such as a later payload version. */
export function decodeCommentPayload(bytes: Uint8Array): CommentEventPayload | undefined {
  const text = decodeUtf8(bytes);
  if (text === undefined) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isPlainObject(json) || Reflect.get(json, "v") !== payloadVersion) return undefined;
  const op: unknown = Reflect.get(json, "op");
  const threadId: unknown = Reflect.get(json, "threadId");
  if (!isUuid(threadId)) return undefined;
  switch (op) {
    case "create": {
      const anchor: unknown = Reflect.get(json, "anchor");
      const body = storedBody(Reflect.get(json, "body"));
      if (!hasExactKeys(json, [...headKeys, "anchor", "body"]) || !isCommentAnchor(anchor) || body === undefined) {
        return undefined;
      }
      return { op, threadId, anchor: anchorOf(anchor), body };
    }
    case "reply": {
      const body = storedBody(Reflect.get(json, "body"));
      return hasExactKeys(json, [...headKeys, "body"]) && body !== undefined ? { op, threadId, body } : undefined;
    }
    case "resolve":
    case "reopen":
      return hasExactKeys(json, headKeys) ? { op, threadId } : undefined;
    case "edit": {
      const commentId: unknown = Reflect.get(json, "commentId");
      const body = storedBody(Reflect.get(json, "body"));
      if (!hasExactKeys(json, [...headKeys, "commentId", "body"]) || !isUuid(commentId) || body === undefined) {
        return undefined;
      }
      return { op, threadId, commentId, body };
    }
    case "delete": {
      const commentId: unknown = Reflect.get(json, "commentId");
      return hasExactKeys(json, [...headKeys, "commentId"]) && isUuid(commentId)
        ? { op, threadId, commentId }
        : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * Folds a Page's comment events into its threads in the order they were opened, applying filed events in log order
 * before pending ones; the first `create` owns a thread, a deleted thread never comes back, and events a thread or its
 * author's role does not allow do nothing.
 */
export function replayComments(events: readonly CommentEventRecord[]): CommentThread[] {
  const threads = new Map<string, CommentThread & { replies: CommentReply[] }>();
  const seen = new Set<string>();
  const deleted = new Set<string>();
  for (const event of [...events].sort(byLogOrder)) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    const { payload } = event;
    const thread = threads.get(payload.threadId);
    switch (payload.op) {
      case "create":
        if (thread !== undefined || deleted.has(payload.threadId)) break;
        threads.set(payload.threadId, {
          id: payload.threadId,
          creator: event.author,
          anchor: payload.anchor,
          status: "open",
          createdAt: event.at,
          replies: [replyOf(event, payload.body)],
        });
        break;
      case "reply":
        thread?.replies.push(replyOf(event, payload.body));
        break;
      case "resolve":
      case "reopen":
        if (thread !== undefined && canResolveCommentThread(event.author, event.authorRole, thread.creator)) {
          thread.status = payload.op === "resolve" ? "resolved" : "open";
        }
        break;
      case "edit": {
        const target = thread?.replies.find((reply) => reply.id === payload.commentId);
        if (target === undefined || !canChangeComment(event.author, target.author)) break;
        target.body = payload.body;
        target.editedAt = event.at;
        break;
      }
      case "delete": {
        const index = thread?.replies.findIndex((reply) => reply.id === payload.commentId) ?? -1;
        const target = thread?.replies[index];
        if (thread === undefined || target === undefined) break;
        if (!canChangeComment(event.author, target.author)) break;
        if (index === 0) {
          threads.delete(thread.id);
          deleted.add(thread.id);
        } else {
          thread.replies.splice(index, 1);
        }
        break;
      }
    }
  }
  return [...threads.values()];
}

function payloadToJson(payload: CommentEventPayload): object | undefined {
  if (!isUuid(payload.threadId)) return undefined;
  const head = { v: payloadVersion, op: payload.op, threadId: payload.threadId };
  switch (payload.op) {
    case "create": {
      const body = normalizeCommentBody(payload.body);
      if (!isCommentAnchor(payload.anchor) || body === undefined) return undefined;
      return { ...head, anchor: anchorOf(payload.anchor), body };
    }
    case "reply": {
      const body = normalizeCommentBody(payload.body);
      return body === undefined ? undefined : { ...head, body };
    }
    case "resolve":
    case "reopen":
      return head;
    case "edit": {
      const body = normalizeCommentBody(payload.body);
      if (!isUuid(payload.commentId) || body === undefined) return undefined;
      return { ...head, commentId: payload.commentId, body };
    }
    case "delete":
      return isUuid(payload.commentId) ? { ...head, commentId: payload.commentId } : undefined;
  }
}

/** Copies only the anchor's own fields in a fixed order, so extra fields never reach the wire. */
function anchorOf({ fromRel, toRel, prefix, quote, suffix }: CommentAnchor): CommentAnchor {
  return { fromRel, toRel, prefix, quote, suffix };
}

/** A body exactly as `normalizeCommentBody` leaves it, so one comment has one encoding. */
function storedBody(value: unknown): string | undefined {
  return typeof value === "string" && normalizeCommentBody(value) === value ? value : undefined;
}

function isRelativePosition(value: unknown): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > maxAnchorRelBase64Length) return false;
  const bytes = decodeBase64(value);
  return bytes !== undefined && bytes.length > 0;
}

/** Text of at most `max` UTF-16 units with no NUL or lone surrogate, which UTF-8 could not carry. */
const isPlainText = (value: unknown, max: number): boolean =>
  typeof value === "string" && value.length <= max && !value.includes("\0") && value.isWellFormed();

function replyOf(event: CommentEventRecord, body: string): CommentReply {
  return {
    id: event.id,
    author: event.author,
    body,
    createdAt: event.at,
    editedAt: null,
    pending: event.number === null,
  };
}

function byLogOrder(a: CommentEventRecord, b: CommentEventRecord): number {
  if (a.number !== null && b.number !== null) return a.number - b.number || compareIds(a.id, b.id);
  if (a.number !== null) return -1;
  if (b.number !== null) return 1;
  return a.localSeq - b.localSeq || compareIds(a.id, b.id);
}

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

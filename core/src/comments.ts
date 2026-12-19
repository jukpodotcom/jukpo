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
  /** Replaces one comment's text, carrying `createdAt`/`origin` (and opening `anchor`) for replay after erasure. */
  | {
      op: "edit";
      threadId: string;
      commentId: string;
      body: string;
      createdAt?: number;
      origin?: number;
      anchor?: CommentAnchor;
    }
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
  /** True when a `delete` record erased the whole thread on the Server, leaving no earlier `create` to inspect. */
  erasesThread?: boolean;
  payload: CommentEventPayload;
};

/** One comment; `editedAt` is when its text last changed, or null if never; `origin` is its first filed log number. */
export type CommentReply = {
  id: string;
  author: string;
  body: string;
  createdAt: number;
  editedAt: number | null;
  pending: boolean;
  origin?: number;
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
      const hasCreatedAt = Object.hasOwn(json, "createdAt");
      const createdAt: unknown = hasCreatedAt ? Reflect.get(json, "createdAt") : undefined;
      const hasOrigin = Object.hasOwn(json, "origin");
      const origin: unknown = hasOrigin ? Reflect.get(json, "origin") : undefined;
      const hasAnchor = Object.hasOwn(json, "anchor");
      const anchor: unknown = hasAnchor ? Reflect.get(json, "anchor") : undefined;
      const expectedKeys: string[] = [...headKeys, "commentId", "body"];
      if (hasCreatedAt) expectedKeys.push("createdAt");
      if (hasOrigin) expectedKeys.push("origin");
      if (hasAnchor) expectedKeys.push("anchor");
      if (
        !hasExactKeys(json, expectedKeys) ||
        !isUuid(commentId) ||
        body === undefined ||
        (hasCreatedAt && !isTimestamp(createdAt)) ||
        (hasOrigin && !isLogNumber(origin)) ||
        (hasAnchor && !isCommentAnchor(anchor))
      ) {
        return undefined;
      }
      return {
        op,
        threadId,
        commentId,
        body,
        ...(hasCreatedAt && isTimestamp(createdAt) ? { createdAt } : {}),
        ...(hasOrigin && isLogNumber(origin) ? { origin } : {}),
        ...(hasAnchor && isCommentAnchor(anchor) ? { anchor: anchorOf(anchor) } : {}),
      };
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
 * Folds a Page's comment events into its threads in creation order, applying filed events in log order before pending
 * ones; works identically when earlier `create` or `reply` records were erased by later self-contained `edit`s or a
 * thread `delete` tombstone.
 */
export function replayComments(events: readonly CommentEventRecord[]): CommentThread[] {
  const ordered: CommentEventRecord[] = [];
  const seen = new Set<string>();
  for (const event of [...events].sort(byLogOrder)) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    ordered.push(event);
  }

  type RankedReply = { reply: CommentReply; origin: number | null; localSeq: number };
  type RankedThread = {
    thread: Omit<CommentThread, "replies"> & { replies: RankedReply[] };
    origin: number | null;
    localSeq: number;
  };

  const threads = new Map<string, RankedThread>();
  const createIndex = new Map<string, number>();
  const deletedThreads = new Set<string>();
  const deletedReplies = new Set<string>();

  // Pass 1: establish each surviving thread from its `create` or (when `create` was erased) its opening `edit`.
  for (let i = 0; i < ordered.length; i++) {
    const event = ordered[i];
    if (event === undefined) continue;
    const { payload } = event;
    const entry = threads.get(payload.threadId);
    if (payload.op === "create") {
      if (entry !== undefined || deletedThreads.has(payload.threadId)) continue;
      createIndex.set(payload.threadId, i);
      const opening = replyOf(event, payload.body);
      threads.set(payload.threadId, {
        origin: event.number,
        localSeq: event.localSeq,
        thread: {
          id: payload.threadId,
          creator: event.author,
          anchor: payload.anchor,
          status: "open",
          createdAt: event.at,
          replies: [{ reply: opening, origin: event.number, localSeq: event.localSeq }],
        },
      });
    } else if (payload.op === "edit" && payload.anchor !== undefined) {
      if (deletedThreads.has(payload.threadId)) continue;
      if (entry === undefined) {
        const createdAt = payload.createdAt ?? event.at;
        const origin = payload.origin ?? event.number;
        const opening: CommentReply = {
          id: payload.commentId,
          author: event.author,
          body: payload.body,
          createdAt,
          editedAt: event.at,
          pending: event.number === null,
          ...(origin === null ? {} : { origin }),
        };
        threads.set(payload.threadId, {
          origin,
          localSeq: event.localSeq,
          thread: {
            id: payload.threadId,
            creator: event.author,
            anchor: payload.anchor,
            status: "open",
            createdAt,
            replies: [{ reply: opening, origin, localSeq: event.localSeq }],
          },
        });
      } else {
        const opening = entry.thread.replies[0]?.reply;
        if (
          opening !== undefined &&
          opening.id === payload.commentId &&
          canChangeComment(event.author, opening.author)
        ) {
          opening.body = payload.body;
          opening.editedAt = event.at;
          opening.pending = event.number === null;
        }
      }
    } else if (payload.op === "delete") {
      const opening = entry?.thread.replies[0]?.reply;
      if (
        (opening !== undefined && opening.id === payload.commentId && canChangeComment(event.author, opening.author)) ||
        (entry === undefined && event.erasesThread === true)
      ) {
        threads.delete(payload.threadId);
        createIndex.delete(payload.threadId);
        deletedThreads.add(payload.threadId);
      }
    }
  }

  // Pass 2: fold replies, reply edits (including materialized edits whose original reply was erased), status, deletes.
  for (let i = 0; i < ordered.length; i++) {
    const event = ordered[i];
    if (event === undefined) continue;
    const { payload } = event;
    if (deletedThreads.has(payload.threadId)) continue;
    const entry = threads.get(payload.threadId);
    if (entry === undefined) continue;
    const createdAtIndex = createIndex.get(payload.threadId);
    if (createdAtIndex !== undefined && i <= createdAtIndex) continue;
    const { thread } = entry;
    switch (payload.op) {
      case "create":
        break;
      case "reply":
        if (!deletedReplies.has(event.id) && !thread.replies.some((item) => item.reply.id === event.id)) {
          thread.replies.push({ reply: replyOf(event, payload.body), origin: event.number, localSeq: event.localSeq });
        }
        break;
      case "resolve":
      case "reopen":
        if (canResolveCommentThread(event.author, event.authorRole, thread.creator)) {
          thread.status = payload.op === "resolve" ? "resolved" : "open";
        }
        break;
      case "edit": {
        if (deletedReplies.has(payload.commentId)) break;
        const target = thread.replies.find((item) => item.reply.id === payload.commentId);
        if (target !== undefined) {
          if (!canChangeComment(event.author, target.reply.author)) break;
          target.reply.body = payload.body;
          target.reply.editedAt = event.at;
          target.reply.pending = event.number === null;
        } else if (payload.anchor === undefined && payload.createdAt !== undefined) {
          const origin = payload.origin ?? event.number;
          thread.replies.push({
            origin,
            localSeq: event.localSeq,
            reply: {
              id: payload.commentId,
              author: event.author,
              body: payload.body,
              createdAt: payload.createdAt,
              editedAt: event.at,
              pending: event.number === null,
              ...(origin === null ? {} : { origin }),
            },
          });
        }
        break;
      }
      case "delete": {
        const index = thread.replies.findIndex((item) => item.reply.id === payload.commentId);
        const target = thread.replies[index]?.reply;
        if (target === undefined) {
          deletedReplies.add(payload.commentId);
          break;
        }
        if (index === 0 || !canChangeComment(event.author, target.author)) break;
        thread.replies.splice(index, 1);
        deletedReplies.add(payload.commentId);
        break;
      }
    }
  }

  return [...threads.values()]
    .sort((a, b) => compareRank(a.origin, a.localSeq, a.thread.id, b.origin, b.localSeq, b.thread.id))
    .map(({ thread }) => {
      const [opening, ...rest] = thread.replies;
      rest.sort((a, b) => compareRank(a.origin, a.localSeq, a.reply.id, b.origin, b.localSeq, b.reply.id));
      return {
        ...thread,
        replies: opening === undefined ? [] : [opening.reply, ...rest.map((item) => item.reply)],
      };
    });
}

function compareRank(
  aOrigin: number | null,
  aSeq: number,
  aId: string,
  bOrigin: number | null,
  bSeq: number,
  bId: string,
): number {
  if (aOrigin !== null && bOrigin !== null) return aOrigin - bOrigin || compareIds(aId, bId);
  if (aOrigin !== null) return -1;
  if (bOrigin !== null) return 1;
  return aSeq - bSeq || compareIds(aId, bId);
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
      if (
        !isUuid(payload.commentId) ||
        body === undefined ||
        (payload.createdAt !== undefined && !isTimestamp(payload.createdAt)) ||
        (payload.origin !== undefined && !isLogNumber(payload.origin)) ||
        (payload.anchor !== undefined && !isCommentAnchor(payload.anchor))
      ) {
        return undefined;
      }
      return {
        ...head,
        commentId: payload.commentId,
        body,
        ...(payload.createdAt === undefined ? {} : { createdAt: payload.createdAt }),
        ...(payload.origin === undefined ? {} : { origin: payload.origin }),
        ...(payload.anchor === undefined ? {} : { anchor: anchorOf(payload.anchor) }),
      };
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

const isTimestamp = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isLogNumber = (value: unknown): value is number => isTimestamp(value) && value > 0;

function replyOf(event: CommentEventRecord, body: string): CommentReply {
  return {
    id: event.id,
    author: event.author,
    body,
    createdAt: event.at,
    editedAt: null,
    pending: event.number === null,
    ...(event.number === null ? {} : { origin: event.number }),
  };
}

function byLogOrder(a: CommentEventRecord, b: CommentEventRecord): number {
  if (a.number !== null && b.number !== null) return a.number - b.number || compareIds(a.id, b.id);
  if (a.number !== null) return -1;
  if (b.number !== null) return 1;
  return a.localSeq - b.localSeq || compareIds(a.id, b.id);
}

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

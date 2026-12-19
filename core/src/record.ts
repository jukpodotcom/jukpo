// Signed and encrypted Space log record envelopes, synchronous JSON wire codecs, and page item discriminated unions.
import sodium from "libsodium-wrappers-sumo";
import { concat, decodeBase64, encodeBase64, encodeUtf8, uint16BE, uint32BE, uint64BE } from "./bytes";
import { decrypt, encrypt } from "./cipher";
import { hasExactKeys, isUuid } from "./protocol";
import type { SpaceRole, VerifiedAuthor } from "./membership";
import { isKeyNumber, type SpaceKey } from "./space-keys";
import type { SigningPublicKey, UserKeys } from "./user-keys";

/** Record kinds in a Space's log; any Member may author a `comment`, and only the Owner and Editors the rest (N5). */
export type RecordKind = "change" | "checkpoint" | "attachment" | "version" | "erase" | "comment";

/** Reserved document IDs for a Space's tree and name/Look; Notes and Attachments use UUID v4 IDs. */
export const treeDocument = "tree";
export const nameDocument = "name";

/**
 * Prior comment records a signed `comment` record erases on the Server and every synced Device:
 * `"thread"` erases an entire thread, `"<uuid>"` edits a slot, and `"delete:<uuid>"` permanently deletes a reply slot.
 */
export type CommentErasure = "thread" | string;

/** Structured view of a `CommentErasure` directive; callers should use this instead of parsing wire strings. */
export type ParsedCommentErasure =
  { kind: "thread" } | { kind: "edit"; commentId: string } | { kind: "delete"; commentId: string };

const deleteErasurePrefix = "delete:";

/** Builds the `erases` directive for deleting an entire thread. */
export function threadErasure(): CommentErasure {
  return "thread";
}

/** Builds the `erases` directive for editing one comment slot. */
export function editErasure(commentId: string): CommentErasure {
  return commentId;
}

/** Builds the `erases` directive for permanently deleting one reply slot. */
export function deleteReplyErasure(commentId: string): CommentErasure {
  return `${deleteErasurePrefix}${commentId}`;
}

/** Parses a `CommentErasure` wire string into its structured form, or undefined when absent or malformed. */
export function parseCommentErasureDirective(erases: CommentErasure | undefined): ParsedCommentErasure | undefined {
  if (erases === undefined) return undefined;
  if (erases === "thread") return { kind: "thread" };
  if (erases.startsWith(deleteErasurePrefix)) {
    const commentId = erases.slice(deleteErasurePrefix.length);
    return isUuid(commentId) ? { kind: "delete", commentId } : undefined;
  }
  return isUuid(erases) ? { kind: "edit", commentId: erases } : undefined;
}

/** Cleartext record header bound into both the AEAD associated data and the author's Ed25519 signature. */
export type RecordHeader = {
  space: string;
  document: string;
  id: string;
  key: number;
  author: string;
  read: number;
} & (
  | { kind: Exclude<RecordKind, "version" | "comment"> }
  | { kind: "version"; saved: number }
  | { kind: "comment"; thread: string; erases?: CommentErasure }
);

/** Record sent to the Server: header, AEAD-sealed payload, and author's Ed25519 signature. */
export type SealedRecord = RecordHeader & { sealed: Uint8Array; signature: Uint8Array };

/** Record returned by the Server with its gapless log number and filing timestamp (ms since epoch). */
export type NumberedRecord = SealedRecord & {
  number: number;
  at: number;
  /** First filed log number and timestamp of an edited comment slot, supplied by the Server (N19). */
  origin?: number;
  createdAt?: number;
};

/** Non-attachment record carried inline inside a paginated Space log response. */
export type PageRecord = Exclude<NumberedRecord, { kind: "attachment" }>;

/** Attachment stub carried in a paginated Space log response without the encrypted file bytes. */
export type AttachmentStub = {
  space: string;
  document: string;
  id: string;
  key: number;
  author: string;
  read: number;
  number: number;
  at: number;
  signature: Uint8Array;
};

/** Discriminated union of items returned by a Space log page. */
export type PageItem = { type: "record"; record: PageRecord } | { type: "attachment-stub"; stub: AttachmentStub };

/** Keys and membership lookup required to verify and decrypt a Space's records. */
export type RecordReader = {
  space: string;
  key: (number: number) => SpaceKey | undefined;
  /**
   * `author`'s signing key and role if they were a Member under Space key `key` as of the entries numbered below
   * `number`; the reader must hold all of those entries, or it judges the record against a stale membership.
   */
  member: (author: string, key: number, number: number) => VerifiedAuthor | undefined;
};

export type OpenRecordFailure =
  | "another-space"
  | "renumbered"
  | "not-a-member"
  | "not-a-writer"
  | "unknown-key"
  | "bad-signature"
  | "corrupt-ciphertext";

/** An opened record's content, with the role its author held where the record sits in the log. */
export type OpenedRecord =
  { ok: true; content: Uint8Array; role: SpaceRole } | { ok: false; reason: OpenRecordFailure };

export type WireRecord = RecordHeader & { sealed: string; signature: string };
export type NumberedWireRecord = WireRecord & { number: number; at: number; origin?: number; createdAt?: number };
export type WireAttachmentStub = Omit<AttachmentStub, "signature"> & { signature: string };
export type WirePageItem =
  | { type: "record"; record: Exclude<NumberedWireRecord, { kind: "attachment" }> }
  | { type: "attachment-stub"; stub: WireAttachmentStub };

const format = 1;
const signatureLength = 64;
const recordPrefix = concat(encodeUtf8("jukpo record\0"), Uint8Array.of(format));

const baseRecordKeys = ["space", "kind", "document", "id", "key", "author", "read", "sealed", "signature"] as const;
const versionRecordKeys = [...baseRecordKeys, "saved"] as const;
const commentRecordKeys = [...baseRecordKeys, "thread"] as const;
const commentEraseRecordKeys = [...commentRecordKeys, "erases"] as const;
const numberedBaseRecordKeys = [...baseRecordKeys, "number", "at"] as const;
const numberedVersionRecordKeys = [...versionRecordKeys, "number", "at"] as const;
const numberedCommentRecordKeys = [...commentRecordKeys, "number", "at"] as const;
const numberedCommentEraseRecordKeys = [...commentEraseRecordKeys, "number", "at"] as const;
const numberedCommentEraseOriginRecordKeys = [...numberedCommentEraseRecordKeys, "origin", "createdAt"] as const;
const attachmentStubKeys = ["space", "document", "id", "key", "author", "read", "number", "at", "signature"] as const;

/** Encrypts `content` under `key` and signs header and ciphertext with `signer`; throws RangeError on a bad header. */
export async function sealRecord(
  header: RecordHeader,
  content: Uint8Array,
  key: SpaceKey,
  signer: UserKeys["signing"],
): Promise<SealedRecord> {
  const encoded = encodeHeader(header);
  if (encoded === undefined) throw new RangeError(`Invalid record header: ${JSON.stringify(header)}`);
  await sodium.ready;
  const sealed = await encrypt(content, encoded, key);
  const signature = sodium.crypto_sign_detached(concat(encoded, sealed), signer.privateKey);
  return { ...header, sealed, signature };
}

/** Verifies that `signer` signed the record's header and sealed content. */
export async function isSignedBy(record: SealedRecord, signer: SigningPublicKey): Promise<boolean> {
  const encoded = encodeHeader(record);
  if (encoded === undefined) return false;
  return verifySignature(encoded, record.sealed, record.signature, signer);
}

/**
 * Verifies Space, numbering, the author's right to write the record's kind, signature, key, and AEAD ciphertext,
 * distinguishing key vs ciphertext errors. A Reader's records other than comments are refused as `not-a-writer`.
 */
export async function openRecord(record: NumberedRecord, reader: RecordReader): Promise<OpenedRecord> {
  if (record.space !== reader.space) return { ok: false, reason: "another-space" };
  if (!isCount(record.read) || !isPositiveCount(record.number) || record.number <= record.read) {
    return { ok: false, reason: "renumbered" };
  }
  const author = reader.member(record.author, record.key, record.number);
  if (author === undefined) return { ok: false, reason: record.kind === "comment" ? "not-a-member" : "not-a-writer" };
  if (record.kind !== "comment" && author.role === "reader") return { ok: false, reason: "not-a-writer" };
  const encoded = encodeHeader(record);
  if (encoded === undefined || !(await verifySignature(encoded, record.sealed, record.signature, author.signing))) {
    return { ok: false, reason: "bad-signature" };
  }
  const key = reader.key(record.key);
  if (key === undefined) return { ok: false, reason: "unknown-key" };
  const content = await decrypt(record.sealed, encoded, key);
  return content === undefined ? { ok: false, reason: "corrupt-ciphertext" } : { ok: true, content, role: author.role };
}

/** Serializes a sealed record to its JSON wire representation synchronously. */
export function recordToWire(record: SealedRecord): WireRecord {
  const { space, document, id, key, author, read } = record;
  const extra =
    record.kind === "version"
      ? { kind: record.kind, saved: record.saved }
      : record.kind === "comment"
        ? {
            kind: record.kind,
            thread: record.thread,
            ...(record.erases === undefined ? {} : { erases: record.erases }),
          }
        : { kind: record.kind };
  return {
    space,
    ...extra,
    document,
    id,
    key,
    author,
    read,
    sealed: encodeBase64(record.sealed),
    signature: encodeBase64(record.signature),
  };
}

/** Serializes a numbered record to its JSON wire representation synchronously. */
export function numberedToWire(record: PageRecord): Exclude<NumberedWireRecord, { kind: "attachment" }>;
export function numberedToWire(record: NumberedRecord): NumberedWireRecord;
export function numberedToWire(record: NumberedRecord): NumberedWireRecord {
  return {
    ...recordToWire(record),
    number: record.number,
    at: record.at,
    ...(record.origin === undefined ? {} : { origin: record.origin }),
    ...(record.createdAt === undefined ? {} : { createdAt: record.createdAt }),
  };
}

/** Serializes a page item (inline record or attachment stub) to JSON synchronously. */
export function pageItemToWire(item: PageItem): WirePageItem {
  if (item.type === "record") {
    return { type: "record", record: numberedToWire(item.record) };
  }
  const { space, document, id, key, author, read, number, at, signature } = item.stub;
  return {
    type: "attachment-stub",
    stub: { space, document, id, key, author, read, number, at, signature: encodeBase64(signature) },
  };
}

/** Parses and validates a wire record synchronously; returns undefined on unknown keys or invalid fields. */
export function parseRecord(json: unknown): SealedRecord | undefined {
  if (
    !hasExactKeys(json, baseRecordKeys) &&
    !hasExactKeys(json, versionRecordKeys) &&
    !hasExactKeys(json, commentRecordKeys) &&
    !hasExactKeys(json, commentEraseRecordKeys)
  ) {
    return undefined;
  }
  return parseSealedFields(json);
}

/** Parses and validates a numbered wire record synchronously; returns undefined on unknown keys or invalid fields. */
export function parseNumberedRecord(json: unknown): NumberedRecord | undefined {
  if (
    !hasExactKeys(json, numberedBaseRecordKeys) &&
    !hasExactKeys(json, numberedVersionRecordKeys) &&
    !hasExactKeys(json, numberedCommentRecordKeys) &&
    !hasExactKeys(json, numberedCommentEraseRecordKeys) &&
    !hasExactKeys(json, numberedCommentEraseOriginRecordKeys)
  ) {
    return undefined;
  }
  const record = parseSealedFields(json);
  const number: unknown = Reflect.get(json, "number");
  const at: unknown = Reflect.get(json, "at");
  if (record === undefined || !isPositiveCount(number) || !isCount(at)) return undefined;
  const hasOrigin = Object.hasOwn(json, "origin");
  const hasCreatedAt = Object.hasOwn(json, "createdAt");
  if (hasOrigin !== hasCreatedAt) return undefined;
  if (hasOrigin) {
    const parsedErasure = record.kind === "comment" ? parseCommentErasureDirective(record.erases) : undefined;
    if (parsedErasure?.kind !== "edit") return undefined;
    const origin: unknown = Reflect.get(json, "origin");
    const createdAt: unknown = Reflect.get(json, "createdAt");
    if (!isPositiveCount(origin) || !isCount(createdAt) || origin > number) return undefined;
    return { ...record, number, at, origin, createdAt };
  }
  return { ...record, number, at };
}

/** Parses and validates a discriminated page item (inline record or attachment stub) synchronously. */
export function parsePageItem(json: unknown): PageItem | undefined {
  if (hasExactKeys(json, ["type", "record"]) && Reflect.get(json, "type") === "record") {
    const record = parseNumberedRecord(Reflect.get(json, "record"));
    if (record === undefined || record.kind === "attachment") return undefined;
    return { type: "record", record };
  }
  if (hasExactKeys(json, ["type", "stub"]) && Reflect.get(json, "type") === "attachment-stub") {
    const stubJson: unknown = Reflect.get(json, "stub");
    if (!hasExactKeys(stubJson, attachmentStubKeys)) return undefined;
    const space: unknown = Reflect.get(stubJson, "space");
    const document: unknown = Reflect.get(stubJson, "document");
    const id: unknown = Reflect.get(stubJson, "id");
    const key: unknown = Reflect.get(stubJson, "key");
    const author: unknown = Reflect.get(stubJson, "author");
    const read: unknown = Reflect.get(stubJson, "read");
    const number: unknown = Reflect.get(stubJson, "number");
    const at: unknown = Reflect.get(stubJson, "at");
    const signatureRaw: unknown = Reflect.get(stubJson, "signature");
    const signature = typeof signatureRaw === "string" ? decodeBase64(signatureRaw) : undefined;
    if (
      !isUuid(space) ||
      !isUuid(document) ||
      !isUuid(id) ||
      !isUuid(author) ||
      typeof key !== "number" ||
      !isKeyNumber(key) ||
      !isCount(read) ||
      !isPositiveCount(number) ||
      !isCount(at) ||
      signature === undefined ||
      signature.length !== signatureLength
    ) {
      return undefined;
    }
    return {
      type: "attachment-stub",
      stub: { space, document, id, key, author, read, number, at, signature },
    };
  }
  return undefined;
}

function parseSealedFields(json: object): SealedRecord | undefined {
  const space: unknown = Reflect.get(json, "space");
  const kind: unknown = Reflect.get(json, "kind");
  const document: unknown = Reflect.get(json, "document");
  const id: unknown = Reflect.get(json, "id");
  const key: unknown = Reflect.get(json, "key");
  const author: unknown = Reflect.get(json, "author");
  const read: unknown = Reflect.get(json, "read");
  const sealedRaw: unknown = Reflect.get(json, "sealed");
  const signatureRaw: unknown = Reflect.get(json, "signature");
  const sealed = typeof sealedRaw === "string" ? decodeBase64(sealedRaw) : undefined;
  const signature = typeof signatureRaw === "string" ? decodeBase64(signatureRaw) : undefined;
  if (
    typeof space !== "string" ||
    typeof document !== "string" ||
    typeof id !== "string" ||
    typeof author !== "string" ||
    typeof key !== "number" ||
    typeof read !== "number" ||
    sealed === undefined ||
    signature === undefined ||
    signature.length !== signatureLength
  ) {
    return undefined;
  }

  let header: RecordHeader;
  if (kind === "version") {
    const saved: unknown = Reflect.get(json, "saved");
    if (typeof saved !== "number" || Object.hasOwn(json, "thread") || Object.hasOwn(json, "erases")) return undefined;
    header = { space, kind, document, id, key, author, read, saved };
  } else if (kind === "comment") {
    const thread: unknown = Reflect.get(json, "thread");
    if (typeof thread !== "string" || Object.hasOwn(json, "saved")) return undefined;
    const erases = Object.hasOwn(json, "erases") ? parseCommentErasure(Reflect.get(json, "erases"), id) : undefined;
    if (Object.hasOwn(json, "erases") && erases === undefined) return undefined;
    header = { space, kind, document, id, key, author, read, thread, ...(erases === undefined ? {} : { erases }) };
  } else if (kind === "change" || kind === "checkpoint" || kind === "attachment" || kind === "erase") {
    if (Object.hasOwn(json, "saved") || Object.hasOwn(json, "thread") || Object.hasOwn(json, "erases")) {
      return undefined;
    }
    header = { space, kind, document, id, key, author, read };
  } else {
    return undefined;
  }

  return isValidHeader(header) ? { ...header, sealed, signature } : undefined;
}

function isValidHeader(header: RecordHeader): boolean {
  if (!isUuid(header.space) || !isUuid(header.id) || !isUuid(header.author)) return false;
  if (!isKeyNumber(header.key) || !isCount(header.read)) return false;
  switch (header.kind) {
    case "change":
    case "checkpoint":
      return header.document === treeDocument || header.document === nameDocument || isUuid(header.document);
    case "attachment":
    case "erase":
      return isUuid(header.document);
    case "comment": {
      if (!isUuid(header.document) || !isUuid(header.thread)) return false;
      if (header.erases === undefined) return true;
      if (!isValidCommentErasure(header.erases, header.id)) return false;
      const parsed = parseCommentErasureDirective(header.erases);
      // Deleting the opening comment must erase the whole thread, never use a reply-delete directive.
      return parsed !== undefined && !(parsed.kind === "delete" && parsed.commentId === header.thread);
    }
    case "version":
      return isUuid(header.document) && isCount(header.saved);
  }
}

function encodeHeader(header: RecordHeader): Uint8Array | undefined {
  if (!isValidHeader(header)) return undefined;
  const framedTexts = [header.space, header.kind, header.document, header.id, header.author].map(frameText);
  return concat(
    recordPrefix,
    uint32BE(header.key),
    uint64BE(header.read),
    ...framedTexts,
    header.kind === "version"
      ? uint64BE(header.saved)
      : header.kind === "comment"
        ? encodeCommentMeta(header.thread, header.erases)
        : new Uint8Array(),
  );
}

function frameText(text: string): Uint8Array {
  const bytes = encodeUtf8(text);
  return concat(uint16BE(bytes.length), bytes);
}

function encodeCommentMeta(thread: string, erases: CommentErasure | undefined): Uint8Array {
  if (erases === undefined) return concat(frameText(thread), Uint8Array.of(0));
  if (erases === "thread") return concat(frameText(thread), Uint8Array.of(1));
  if (erases.startsWith(deleteErasurePrefix)) {
    return concat(frameText(thread), Uint8Array.of(3), frameText(erases.slice(deleteErasurePrefix.length)));
  }
  return concat(frameText(thread), Uint8Array.of(2), frameText(erases));
}

function parseCommentErasure(raw: unknown, selfId: string): CommentErasure | undefined {
  if (raw === "thread") return "thread";
  if (typeof raw !== "string") return undefined;
  if (raw.startsWith(deleteErasurePrefix)) {
    const target = raw.slice(deleteErasurePrefix.length);
    return isUuid(target) && target !== selfId ? raw : undefined;
  }
  return isUuid(raw) && raw !== selfId ? raw : undefined;
}

function isValidCommentErasure(erases: CommentErasure, selfId: string): boolean {
  return parseCommentErasure(erases, selfId) !== undefined;
}

async function verifySignature(
  encodedHeader: Uint8Array,
  sealed: Uint8Array,
  signature: Uint8Array,
  signer: SigningPublicKey,
): Promise<boolean> {
  if (signature.length !== signatureLength) return false;
  await sodium.ready;
  return sodium.crypto_sign_verify_detached(signature, concat(encodedHeader, sealed), signer);
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isPositiveCount = (value: unknown): value is number => isCount(value) && value > 0;

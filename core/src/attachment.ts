// Attachment plaintext framing, sealing and opening, and the HTTP header names carrying an Attachment's signed header.
// Hides the versioned plaintext byte layout so App and Server never frame or parse it by hand.
import { concat, decodeUtf8, encodeUtf8, uint16BE } from "./bytes";
import { sealOverheadBytes } from "./cipher";
import {
  openRecord,
  sealRecord,
  type NumberedRecord,
  type OpenRecordFailure,
  type RecordHeader,
  type RecordReader,
  type SealedRecord,
} from "./record";
import type { SpaceKey } from "./space-keys";
import type { UserKeys } from "./user-keys";

/** F2: largest sealed Attachment body the Server accepts. */
export const ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024;

/** Largest UTF-8 byte length of an Attachment's file name or MIME type. */
export const ATTACHMENT_MAX_HEADER_FIELD_BYTES = 65_535;

/** HTTP headers carrying an Attachment record's signed header alongside its raw sealed body. */
export const ATTACHMENT_HEADERS = {
  recordId: "Jukpo-Record-Id",
  key: "Jukpo-Key",
  read: "Jukpo-Read",
  signature: "Jukpo-Signature",
  author: "Jukpo-Author",
  number: "Jukpo-Number",
  at: "Jukpo-At",
} as const;

/** Decrypted Attachment: original file name, MIME type, and file bytes. */
export type AttachmentPayload = { name: string; mime: string; data: Uint8Array };

/** Signed header fields of an Attachment record; its document is the Attachment ID. */
export type AttachmentHeader = Omit<RecordHeader & { kind: "attachment" }, "kind">;
export type NumberedAttachment = NumberedRecord & { kind: "attachment" };

export type OpenedAttachment =
  { ok: true; attachment: AttachmentPayload } | { ok: false; reason: OpenRecordFailure | "corrupt-attachment" };

const version = 1;
const prefixLength = 5;

/** True when `payload` can be sealed and its sealed body stays within the Server's 50 MB limit (F2). */
export function attachmentFits(payload: AttachmentPayload): boolean {
  if (!payload.name.isWellFormed() || !payload.mime.isWellFormed()) return false;
  const name = encodeUtf8(payload.name).length;
  const mime = encodeUtf8(payload.mime).length;
  if (name > ATTACHMENT_MAX_HEADER_FIELD_BYTES || mime > ATTACHMENT_MAX_HEADER_FIELD_BYTES) return false;
  return sealOverheadBytes + prefixLength + name + mime + payload.data.length <= ATTACHMENT_MAX_BYTES;
}

/** Frames `payload`; throws RangeError for a name or MIME type over 65,535 UTF-8 bytes or with a lone surrogate. */
function packAttachment(payload: AttachmentPayload): Uint8Array {
  const name = encodeUtf8(payload.name);
  const mime = encodeUtf8(payload.mime);
  if (name.length > ATTACHMENT_MAX_HEADER_FIELD_BYTES || mime.length > ATTACHMENT_MAX_HEADER_FIELD_BYTES) {
    throw new RangeError(`Attachment name and MIME type must each fit in ${ATTACHMENT_MAX_HEADER_FIELD_BYTES} bytes`);
  }
  return concat(Uint8Array.of(version), uint16BE(name.length), uint16BE(mime.length), name, mime, payload.data);
}

/** Reads a framed Attachment; returns undefined for a truncated frame, unknown version, or malformed UTF-8. */
function unpackAttachment(bytes: Uint8Array): AttachmentPayload | undefined {
  if (bytes.length < prefixLength || bytes[0] !== version) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nameEnd = prefixLength + view.getUint16(1);
  const mimeEnd = nameEnd + view.getUint16(3);
  if (mimeEnd > bytes.length) return undefined;
  const name = decodeUtf8(bytes.subarray(prefixLength, nameEnd));
  const mime = decodeUtf8(bytes.subarray(nameEnd, mimeEnd));
  if (name === undefined || mime === undefined) return undefined;
  return { name, mime, data: bytes.slice(mimeEnd) };
}

/** Frames, encrypts, and signs an Attachment; throws RangeError on an invalid header or an unframeable name or MIME. */
export async function sealAttachment(
  header: AttachmentHeader,
  payload: AttachmentPayload,
  key: SpaceKey,
  signer: UserKeys["signing"],
): Promise<SealedRecord> {
  return sealRecord({ ...header, kind: "attachment" }, packAttachment(payload), key, signer);
}

/** Verifies and decrypts a downloaded Attachment record, then reads its framed payload. */
export async function openAttachment(record: NumberedAttachment, reader: RecordReader): Promise<OpenedAttachment> {
  const opened = await openRecord(record, reader);
  if (!opened.ok) return opened;
  const attachment = unpackAttachment(opened.content);
  return attachment === undefined ? { ok: false, reason: "corrupt-attachment" } : { ok: true, attachment };
}

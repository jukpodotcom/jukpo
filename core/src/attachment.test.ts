import { describe, expect, it } from "vitest";
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_HEADER_FIELD_BYTES,
  attachmentFits,
  openAttachment,
  sealAttachment,
  type AttachmentHeader,
  type AttachmentPayload,
  type NumberedAttachment,
} from "./attachment";
import { sealRecord, type RecordReader } from "./record";
import { newSpaceKey } from "./space-keys";
import { newUserKeys } from "./user-keys";

const alex = await newUserKeys();
const key = await newSpaceKey();
const header: AttachmentHeader = {
  space: "0b6c3f9e-2f0a-4c1e-9d6b-3a2f1e0d9c8b",
  document: "6bc29f5e-8f60-4c7e-93c1-908f7e6d5c4b",
  id: "3e9f6c2b-5c3d-4f4b-a09e-6d5c4b3a2f1e",
  key: 1,
  author: "4fa07d3c-6d4e-4a5c-b1af-7e6d5c4b3a2f",
  read: 3,
};
const reader: RecordReader = {
  space: header.space,
  key: (number) => (number === 1 ? key : undefined),
  member: (author) => (author === header.author ? { signing: alex.signing.publicKey, role: "editor" } : undefined),
};

/** Seals and opens `payload` through the public contract, so every framing rule is checked end to end. */
async function roundTrip(payload: AttachmentPayload) {
  const sealed = await sealAttachment(header, payload, key, alex.signing);
  const record: NumberedAttachment = { ...sealed, kind: "attachment", number: 4, at: 1 };
  return openAttachment(record, reader);
}

/** Seals raw plaintext as a well-signed Attachment record, so only its framing can be wrong. */
async function openFrame(frame: Uint8Array) {
  const sealed = await sealRecord({ ...header, kind: "attachment" }, frame, key, alex.signing);
  const record: NumberedAttachment = { ...sealed, kind: "attachment", number: 4, at: 1 };
  return openAttachment(record, reader);
}

const corrupt = { ok: false, reason: "corrupt-attachment" };

describe("Attachment framing through sealAttachment and openAttachment", () => {
  it.each<AttachmentPayload>([
    { name: "empty.txt", mime: "text/plain", data: new Uint8Array() },
    { name: "photo.png", mime: "image/png", data: Uint8Array.from({ length: 1024 }, (_, i) => i % 256) },
    { name: "résumé 日本語 🎉.pdf", mime: "application/pdf", data: Uint8Array.of(0, 255, 0) },
    { name: "", mime: "", data: Uint8Array.of(7) },
  ])("round-trips $name", async (payload) => {
    expect(await roundTrip(payload)).toEqual({ ok: true, attachment: payload });
  });

  it("accepts a name and MIME type of exactly 65,535 bytes", async () => {
    const longest = "a".repeat(ATTACHMENT_MAX_HEADER_FIELD_BYTES);
    const payload = { name: longest, mime: longest, data: Uint8Array.of(1, 2) };
    expect(await roundTrip(payload)).toEqual({ ok: true, attachment: payload });
  });

  it.each([
    { name: "a".repeat(ATTACHMENT_MAX_HEADER_FIELD_BYTES + 1), mime: "text/plain" },
    { name: "a.txt", mime: "a".repeat(ATTACHMENT_MAX_HEADER_FIELD_BYTES + 1) },
    { name: "é".repeat(32_768), mime: "text/plain" },
    { name: "bad\ud800.txt", mime: "text/plain" },
    { name: "a.txt", mime: "text/\udfff" },
  ])("throws RangeError instead of truncating or replacing an unframeable field", async ({ name, mime }) => {
    await expect(sealAttachment(header, { name, mime, data: new Uint8Array() }, key, alex.signing)).rejects.toThrow(
      RangeError,
    );
  });

  it("opens a hand-built version 1 frame", async () => {
    const frame = Uint8Array.of(1, 0, 1, 0, 2, 0x61, 0x62, 0x63, 9, 8);
    expect(await openFrame(frame)).toEqual({
      ok: true,
      attachment: { name: "a", mime: "bc", data: Uint8Array.of(9, 8) },
    });
  });

  it.each([
    { frame: new Uint8Array(), why: "empty" },
    { frame: Uint8Array.of(1, 0, 0, 0), why: "shorter than the prefix" },
    { frame: Uint8Array.of(2, 0, 0, 0, 0), why: "an unknown version" },
    { frame: Uint8Array.of(0, 0, 0, 0, 0), why: "version zero" },
    { frame: Uint8Array.of(1, 0xff, 0xff, 0, 0), why: "a name length past the end" },
    { frame: Uint8Array.of(1, 0, 1, 0, 1, 0x61), why: "a MIME length past the end" },
    { frame: Uint8Array.of(1, 0, 1, 0, 0, 0xff), why: "a name that is not UTF-8" },
    { frame: Uint8Array.of(1, 0, 0, 0, 2, 0xc3, 0x28), why: "a MIME type that is not UTF-8" },
    { frame: Uint8Array.of(1, 0, 3, 0, 0, 0xed, 0xa0, 0x80), why: "an encoded lone surrogate" },
  ])("reports a frame with $why as corrupt-attachment", async ({ frame }) => {
    expect(await openFrame(frame)).toEqual(corrupt);
  });
});

describe("sealAttachment and openAttachment signatures", () => {
  const payload = { name: "notes.md", mime: "text/markdown", data: Uint8Array.of(1, 2, 3, 4) };

  it("refuses a tampered header, ciphertext, or signature", async () => {
    const sealed = await sealAttachment(header, payload, key, alex.signing);
    const record: NumberedAttachment = { ...sealed, kind: "attachment", number: 4, at: 1 };
    const flipped = record.sealed.slice();
    flipped.set([(flipped.at(-1) ?? 0) ^ 1], flipped.length - 1);
    const signature = record.signature.slice();
    signature.set([(signature.at(0) ?? 0) ^ 1], 0);
    for (const tampered of [
      { ...record, read: 2 },
      { ...record, document: "2d8e5b1a-4b2c-4e3a-9f8d-5c4b3a2f1e0d" },
      { ...record, sealed: flipped },
      { ...record, signature },
    ]) {
      expect(await openAttachment(tampered, reader)).toEqual({ ok: false, reason: "bad-signature" });
    }
  });
});

describe("attachmentFits", () => {
  it("matches the sealed body size at the 50 MB limit", async () => {
    const base = { name: "big.bin", mime: "application/octet-stream" };
    const small = await sealAttachment(header, { ...base, data: Uint8Array.of(1) }, key, alex.signing);
    const overhead = small.sealed.length - 1;
    const largest = { ...base, data: new Uint8Array(ATTACHMENT_MAX_BYTES - overhead) };
    expect(attachmentFits(largest)).toBe(true);
    expect((await sealAttachment(header, largest, key, alex.signing)).sealed.length).toBe(ATTACHMENT_MAX_BYTES);
    expect(attachmentFits({ ...base, data: new Uint8Array(ATTACHMENT_MAX_BYTES - overhead + 1) })).toBe(false);
  });

  it("refuses names and MIME types that cannot be framed", () => {
    const data = Uint8Array.of(1);
    expect(attachmentFits({ name: "a".repeat(ATTACHMENT_MAX_HEADER_FIELD_BYTES + 1), mime: "", data })).toBe(false);
    expect(attachmentFits({ name: "a", mime: "a".repeat(ATTACHMENT_MAX_HEADER_FIELD_BYTES + 1), data })).toBe(false);
    expect(attachmentFits({ name: "\ud800", mime: "text/plain", data })).toBe(false);
  });
});

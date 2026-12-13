import { describe, expect, it } from "vitest";
import {
  ATTACHMENT_MAX_HEADER_FIELD_BYTES,
  openAttachment,
  packAttachment,
  sealAttachment,
  unpackAttachment,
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
  writer: (author) => (author === header.author ? alex.signing.publicKey : undefined),
};

describe("packAttachment and unpackAttachment", () => {
  it.each<AttachmentPayload>([
    { name: "empty.txt", mime: "text/plain", data: new Uint8Array() },
    { name: "photo.png", mime: "image/png", data: Uint8Array.from({ length: 1024 }, (_, i) => i % 256) },
    { name: "résumé 日本語 🎉.pdf", mime: "application/pdf", data: Uint8Array.of(0, 255, 0) },
    { name: "", mime: "", data: Uint8Array.of(7) },
  ])("round-trips $name", (payload) => {
    expect(unpackAttachment(packAttachment(payload))).toEqual(payload);
  });

  it("accepts a name and MIME type of exactly 65,535 bytes", () => {
    const longest = "a".repeat(ATTACHMENT_MAX_HEADER_FIELD_BYTES);
    const payload = { name: longest, mime: longest, data: Uint8Array.of(1, 2) };
    expect(unpackAttachment(packAttachment(payload))).toEqual(payload);
  });

  it.each([
    { name: "a".repeat(ATTACHMENT_MAX_HEADER_FIELD_BYTES + 1), mime: "text/plain" },
    { name: "a.txt", mime: "a".repeat(ATTACHMENT_MAX_HEADER_FIELD_BYTES + 1) },
    { name: "é".repeat(32_768), mime: "text/plain" },
  ])("throws RangeError instead of truncating an oversized field", ({ name, mime }) => {
    expect(() => packAttachment({ name, mime, data: new Uint8Array() })).toThrow(RangeError);
  });

  it("refuses truncated, bad-version, out-of-bounds, and malformed UTF-8 frames", () => {
    const packed = packAttachment({ name: "a.txt", mime: "text/plain", data: Uint8Array.of(1) });
    expect(unpackAttachment(new Uint8Array())).toBeUndefined();
    expect(unpackAttachment(packed.subarray(0, 4))).toBeUndefined();
    expect(unpackAttachment(packed.subarray(0, 10))).toBeUndefined();
    expect(unpackAttachment(Uint8Array.of(2, ...packed.subarray(1)))).toBeUndefined();
    expect(unpackAttachment(Uint8Array.of(1, 0xff, 0xff, 0, 0))).toBeUndefined();
    expect(unpackAttachment(Uint8Array.of(1, 0, 1, 0, 0, 0xff))).toBeUndefined();
    expect(unpackAttachment(Uint8Array.of(1, 0, 0, 0, 2, 0xc3, 0x28))).toBeUndefined();
  });

  it("reads a frame from a subarray view with a non-zero byte offset", () => {
    const payload = { name: "a.txt", mime: "text/plain", data: Uint8Array.of(9, 8) };
    const padded = Uint8Array.of(42, 42, ...packAttachment(payload));
    expect(unpackAttachment(padded.subarray(2))).toEqual(payload);
  });
});

describe("sealAttachment and openAttachment", () => {
  const payload = { name: "notes.md", mime: "text/markdown", data: Uint8Array.of(1, 2, 3, 4) };

  it("round-trips a sealed Attachment through openAttachment", async () => {
    const sealed = await sealAttachment(header, payload, key, alex.signing);
    expect(sealed.kind).toBe("attachment");
    const record: NumberedAttachment = { ...sealed, kind: "attachment", number: 4, at: 1 };
    expect(await openAttachment(record, reader)).toEqual({ ok: true, attachment: payload });
  });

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

  it("reports a well-signed record whose plaintext is not a valid frame as corrupt-attachment", async () => {
    const sealed = await sealRecord({ ...header, kind: "attachment" }, Uint8Array.of(9), key, alex.signing);
    const record: NumberedAttachment = { ...sealed, kind: "attachment", number: 4, at: 1 };
    expect(await openAttachment(record, reader)).toEqual({ ok: false, reason: "corrupt-attachment" });
  });

  it("throws RangeError before sealing an oversized name", async () => {
    const name = "a".repeat(ATTACHMENT_MAX_HEADER_FIELD_BYTES + 1);
    await expect(sealAttachment(header, { ...payload, name }, key, alex.signing)).rejects.toThrow(RangeError);
  });
});

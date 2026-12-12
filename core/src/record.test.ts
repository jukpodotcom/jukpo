import { describe, expect, it } from "vitest";
import { newSpaceKey, type SpaceKey } from "./space-keys";
import { newUserKeys } from "./user-keys";
import {
  isSignedBy,
  nameDocument,
  numberedToWire,
  openRecord,
  pageItemToWire,
  parseNumberedRecord,
  parsePageItem,
  parseRecord,
  recordToWire,
  sealRecord,
  treeDocument,
  type NumberedRecord,
  type PageItem,
  type RecordHeader,
  type RecordReader,
} from "./record";

const alex = await newUserKeys();
const sam = await newUserKeys();
const key = await newSpaceKey();
const ids = {
  space: "0b6c3f9e-2f0a-4c1e-9d6b-3a2f1e0d9c8b",
  other: "1c7d4a0f-3a1b-4d2f-8e7c-4b3a2f1e0d9c",
  note: "2d8e5b1a-4b2c-4e3a-9f8d-5c4b3a2f1e0d",
  change: "3e9f6c2b-5c3d-4f4b-a09e-6d5c4b3a2f1e",
  alex: "4fa07d3c-6d4e-4a5c-b1af-7e6d5c4b3a2f",
  version: "5ab18e4d-7e5f-4b6d-82b0-8f7e6d5c4b3a",
  attachment: "6bc29f5e-8f60-4c7e-93c1-908f7e6d5c4b",
};

const header: RecordHeader = {
  space: ids.space,
  kind: "change",
  document: ids.note,
  id: ids.change,
  key: 1,
  author: ids.alex,
  read: 41,
};

const versionHeader: RecordHeader = {
  ...header,
  kind: "version",
  id: ids.version,
  saved: Date.parse("2026-12-09T12:00:00Z"),
};

const content = Uint8Array.of(1, 2, 3, 250);

const reader: RecordReader = {
  space: ids.space,
  key: (number) => (number === 1 ? key : undefined),
  writer: (author) => (author === ids.alex ? alex.signing.publicKey : undefined),
};

async function numbered(number: number, target: RecordHeader = header): Promise<NumberedRecord> {
  return { ...(await sealRecord(target, content, key, alex.signing)), number, at: 1_000 };
}

describe("openRecord", () => {
  it("opens records sealed by a writer when numbered after read", async () => {
    expect(await openRecord(await numbered(42), reader)).toEqual({ ok: true, content });
    expect(await openRecord(await numbered(1, { ...header, read: 0, document: treeDocument }), reader)).toEqual({
      ok: true,
      content,
    });
    expect(await openRecord(await numbered(1, { ...header, read: 0, document: nameDocument }), reader)).toEqual({
      ok: true,
      content,
    });
    expect(await openRecord(await numbered(42, versionHeader), reader)).toEqual({ ok: true, content });
  });

  it("rejects tampering on every header field", async () => {
    const record = await numbered(42);
    const anyWriter: RecordReader = { ...reader, writer: () => alex.signing.publicKey };

    for (const tampered of [
      { ...record, document: treeDocument },
      { ...record, document: ids.other },
      { ...record, kind: "checkpoint" as const },
      { ...record, id: ids.other },
      { ...record, read: 40 },
      { ...record, author: ids.other },
    ]) {
      expect(await openRecord(tampered, anyWriter)).toEqual({ ok: false, reason: "bad-signature" });
    }

    expect(await openRecord({ ...record, space: ids.other }, reader)).toEqual({ ok: false, reason: "another-space" });
    expect(await openRecord({ ...record, key: 2 }, reader)).toEqual({ ok: false, reason: "bad-signature" });
    expect(await openRecord({ ...record, key: 2 }, { ...reader, key: () => key })).toEqual({
      ok: false,
      reason: "bad-signature",
    });
  });

  it("rejects tampering on version saved timestamp or kind", async () => {
    const record = await numbered(42, versionHeader);
    if (record.kind !== "version") throw new Error("Expected version record");

    for (const tampered of [
      { ...record, saved: record.saved - 1 },
      { ...record, kind: "change" as const },
    ]) {
      expect(await openRecord(tampered, reader)).toEqual({ ok: false, reason: "bad-signature" });
    }
  });

  it("rejects records numbered at or below read (E12)", async () => {
    expect(await openRecord(await numbered(41), reader)).toEqual({ ok: false, reason: "renumbered" });
    expect(await openRecord(await numbered(3), reader)).toEqual({ ok: false, reason: "renumbered" });
    expect(await openRecord(await numbered(0), reader)).toEqual({ ok: false, reason: "renumbered" });
  });

  it("distinguishes unknown-key from corrupt-ciphertext and rejects non-writers or bad signatures", async () => {
    const record = await numbered(42);
    expect(await openRecord(record, { ...reader, writer: () => undefined })).toEqual({
      ok: false,
      reason: "not-a-writer",
    });
    expect(await openRecord(record, { ...reader, key: () => undefined })).toEqual({
      ok: false,
      reason: "unknown-key",
    });
    expect(await openRecord(record, { ...reader, writer: () => sam.signing.publicKey })).toEqual({
      ok: false,
      reason: "bad-signature",
    });

    const flipped = record.sealed.slice();
    flipped[30] = (flipped[30] ?? 0) ^ 1;
    expect(await openRecord({ ...record, sealed: flipped }, reader)).toEqual({ ok: false, reason: "bad-signature" });

    // Valid signature by writer, but sealed under a different key of the same number -> corrupt-ciphertext.
    const wrongKey: SpaceKey = await newSpaceKey();
    const wrongKeyRecord = { ...(await sealRecord(header, content, wrongKey, alex.signing)), number: 42, at: 1_000 };
    expect(await openRecord(wrongKeyRecord, reader)).toEqual({ ok: false, reason: "corrupt-ciphertext" });
  });
});

describe("sealRecord", () => {
  it("encrypts content and produces a signature verified only by the author", async () => {
    const record = await sealRecord(header, content, key, alex.signing);
    expect(record).toMatchObject(header);
    const containsPlaintext = record.sealed.some((_, at) =>
      content.every((byte, offset) => record.sealed[at + offset] === byte),
    );
    expect(containsPlaintext).toBe(false);
    expect(await isSignedBy(record, alex.signing.publicKey)).toBe(true);
    expect(await isSignedBy(record, sam.signing.publicKey)).toBe(false);
  });

  it.each([
    { ...header, space: "not-a-uuid" },
    { ...header, id: ids.change.toUpperCase() },
    { ...header, author: "alex" },
    { ...header, document: "trees" },
    { ...header, kind: "erase" as const, document: treeDocument },
    { ...header, kind: "attachment" as const, document: nameDocument },
    { ...versionHeader, document: treeDocument },
    { ...header, key: 0 },
    { ...header, key: 2 ** 32 },
    { ...header, key: 1.5 },
    { ...header, read: -1 },
    { ...header, read: 0.5 },
    { ...versionHeader, saved: -1 },
    { ...versionHeader, saved: 0.5 },
  ])("rejects invalid header %j with RangeError", async (badHeader) => {
    await expect(sealRecord(badHeader, content, key, alex.signing)).rejects.toThrow(RangeError);
  });
});

describe("record wire codecs and page items", () => {
  it.each([
    ["change", header],
    ["checkpoint", { ...header, kind: "checkpoint" }],
    ["attachment", { ...header, kind: "attachment", document: ids.attachment, id: ids.attachment }],
    ["version", versionHeader],
    ["erase", { ...header, kind: "erase" }],
  ] satisfies [string, RecordHeader][])("round-trips %s records synchronously through JSON", async (_, target) => {
    const record = await numbered(42, target);
    const wire = numberedToWire(record);
    expect(parseNumberedRecord(JSON.parse(JSON.stringify(wire)))).toEqual(record);

    const unnumbered = await sealRecord(target, content, key, alex.signing);
    expect(parseRecord(JSON.parse(JSON.stringify(recordToWire(unnumbered))))).toEqual(unnumbered);
  });

  it("round-trips discriminated page items (inline records and attachment stubs)", async () => {
    const changeRecord = await numbered(42, header);
    if (changeRecord.kind === "attachment") throw new Error("Expected non-attachment");
    const recordItem: PageItem = { type: "record", record: changeRecord };
    expect(parsePageItem(JSON.parse(JSON.stringify(pageItemToWire(recordItem))))).toEqual(recordItem);

    const attachmentRecord = await numbered(43, {
      ...header,
      kind: "attachment",
      document: ids.attachment,
      id: ids.attachment,
    });
    const stubItem: PageItem = {
      type: "attachment-stub",
      stub: {
        space: attachmentRecord.space,
        document: attachmentRecord.document,
        id: attachmentRecord.id,
        key: attachmentRecord.key,
        author: attachmentRecord.author,
        read: attachmentRecord.read,
        number: attachmentRecord.number,
        at: attachmentRecord.at,
        signature: attachmentRecord.signature,
      },
    };
    expect(parsePageItem(JSON.parse(JSON.stringify(pageItemToWire(stubItem))))).toEqual(stubItem);

    // Inline page records cannot carry kind: "attachment".
    expect(parsePageItem({ type: "record", record: numberedToWire(attachmentRecord) })).toBeUndefined();
    // Attachment stubs reject extra fields (like sealed) and invalid stub/wrapper fields.
    const wireStub = pageItemToWire(stubItem);
    if (wireStub.type !== "attachment-stub") throw new Error("Expected stub");
    expect(parsePageItem({ type: "attachment-stub", stub: { ...wireStub.stub, sealed: "" } })).toBeUndefined();
    expect(
      parsePageItem({ type: "attachment-stub", stub: { ...wireStub.stub, document: treeDocument } }),
    ).toBeUndefined();
    expect(parsePageItem({ type: "attachment-stub", stub: { ...wireStub.stub, signature: "AAAA" } })).toBeUndefined();
    expect(parsePageItem({ type: "attachment-stub", stub: { ...wireStub.stub, key: 0 } })).toBeUndefined();
    expect(parsePageItem({ type: "attachment-stub", stub: { ...wireStub.stub, number: 0 } })).toBeUndefined();
    expect(parsePageItem({ type: "other", stub: wireStub.stub })).toBeUndefined();
    expect(parsePageItem({ ...wireStub, extra: true })).toBeUndefined();
  });

  it.each([
    { space: "not a uuid" },
    { id: ids.change.toUpperCase() },
    { kind: "version" },
    { kind: "version", saved: -1 },
    { kind: "version", saved: 1_000, document: treeDocument },
    { kind: "erase", document: treeDocument },
    { kind: "attachment", document: nameDocument },
    { kind: "snapshot" },
    { saved: 1_000 },
    { document: "trees" },
    { key: 0 },
    { read: -1 },
    { read: "41" },
    { sealed: "not base64!" },
    { signature: "AAAA" },
    { signature: 7 },
    { extra: true },
  ])("rejects malformed wire record %j", async (changed) => {
    const wire = recordToWire(await sealRecord(header, content, key, alex.signing));
    expect(parseRecord({ ...wire, ...changed })).toBeUndefined();
  });

  it.each([{ number: 0 }, { number: 1.5 }, { at: -1 }, { at: null }, { extra: 1 }])(
    "rejects malformed numbered wire record %j",
    async (changed) => {
      const wire = numberedToWire(await numbered(42));
      expect(parseNumberedRecord({ ...wire, ...changed })).toBeUndefined();
    },
  );
});

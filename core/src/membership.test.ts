import sodium from "libsodium-wrappers-sumo";
import { describe, expect, it } from "vitest";
import { concat, encodeBase64, encodeUtf8 } from "./bytes";
import {
  applyEntry,
  canWrite,
  entryToWire,
  numberedEntryToWire,
  openEntryKeys,
  parseEntry,
  parseNumberedEntry,
  readEntry,
  writeOpenEntry,
  type SignedMembershipEntry,
} from "./membership";
import { newUserKeys, type UserKeys } from "./user-keys";

await sodium.ready;

const alex = {
  id: "4fa07d3c-6d4e-4a5c-b1af-7e6d5c4b3a2f",
  username: "alex",
  keys: await newUserKeys(),
};
const sam = {
  id: "5ab18e4d-7e5f-4b6d-82b0-8f7e6d5c4b3a",
  username: "sam",
  keys: await newUserKeys(),
};
const spaceId = "0b6c3f9e-2f0a-4c1e-9d6b-3a2f1e0d9c8b";
const otherSpaceId = "1c7d4a0f-3a1b-4d2f-8e7c-4b3a2f1e0d9c";

async function signRawBody(body: object, signing: UserKeys["signing"]): Promise<SignedMembershipEntry> {
  const bytes = encodeUtf8(JSON.stringify(body));
  const signature = sodium.crypto_sign_detached(concat(encodeUtf8("jukpo membership\0"), bytes), signing.privateKey);
  const parsed = await readEntry(bytes, signature);
  if (parsed === undefined) throw new Error("Expected valid raw entry");
  return parsed;
}

function openBody(owner: typeof alex, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 1,
    space: spaceId,
    previous: null,
    change: {
      type: "open",
      owner: {
        id: owner.id,
        username: owner.username,
        signing: encodeBase64(owner.keys.signing.publicKey),
        encryption: encodeBase64(owner.keys.encryption.publicKey),
      },
    },
    successor: null,
    key: { number: 1, wrapped: { [owner.id]: encodeBase64(Uint8Array.of(1, 2, 3)) }, previous: null },
    ...overrides,
  };
}

describe("open membership entry", () => {
  it("creates, applies, unwraps key 1, and checks write permission for the Owner", async () => {
    const { entry, key } = await writeOpenEntry(spaceId, alex);
    const applied = await applyEntry(spaceId, undefined, entry);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(applied.membership).toEqual({
      space: spaceId,
      madeBy: applied.signer,
      owner: applied.signer,
      members: [],
      successor: null,
      key: 1,
      rekey: false,
      head: entry.hash,
    });
    expect(canWrite(applied.membership, alex.id)).toBe(true);
    expect(canWrite(applied.membership, sam.id)).toBe(false);

    const keys = await openEntryKeys(spaceId, [{ entry, signer: applied.signer }], alex);
    expect(keys.get(1)).toEqual(key);

    // Another user cannot unwrap the owner's SpaceKey.
    const samKeys = await openEntryKeys(spaceId, [{ entry, signer: applied.signer }], sam);
    expect(samKeys.size).toBe(0);

    // Wrong signer or wrong space rejects the wrapped SpaceKey signature.
    const wrongSigner = { ...applied.signer, signing: sam.keys.signing.publicKey };
    expect((await openEntryKeys(spaceId, [{ entry, signer: wrongSigner }], alex)).size).toBe(0);
    expect((await openEntryKeys(otherSpaceId, [{ entry, signer: applied.signer }], alex)).size).toBe(0);
  });

  it("refuses another space, out-of-order previous hash, duplicate open, and tampered bytes, hash, or fields", async () => {
    const { entry } = await writeOpenEntry(spaceId, alex);
    const applied = await applyEntry(spaceId, undefined, entry);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(await applyEntry(otherSpaceId, undefined, entry)).toEqual({ ok: false, reason: "another-space" });

    const outOfOrder = await signRawBody(openBody(alex, { previous: "a".repeat(64) }), alex.keys.signing);
    expect(await applyEntry(spaceId, undefined, outOfOrder)).toEqual({ ok: false, reason: "out-of-order" });

    const duplicateOpen = await signRawBody(openBody(alex, { previous: entry.hash }), alex.keys.signing);
    expect(await applyEntry(spaceId, applied.membership, duplicateOpen)).toEqual({ ok: false, reason: "not-allowed" });

    const flippedSig = entry.signature.slice();
    flippedSig[0] = (flippedSig[0] ?? 0) ^ 1;
    expect(await applyEntry(spaceId, undefined, { ...entry, signature: flippedSig })).toEqual({
      ok: false,
      reason: "bad-signature",
    });

    const flippedBytes = entry.bytes.slice();
    flippedBytes[flippedBytes.length - 1] = (flippedBytes[flippedBytes.length - 1] ?? 0) ^ 1;
    expect(await applyEntry(spaceId, undefined, { ...entry, bytes: flippedBytes })).toEqual({
      ok: false,
      reason: "bad-signature",
    });

    expect(await applyEntry(spaceId, undefined, { ...entry, signature: new Uint8Array(10) })).toEqual({
      ok: false,
      reason: "bad-signature",
    });

    // Forged hash or mutated JS fields that diverge from the signed bytes are rejected.
    expect(await applyEntry(spaceId, undefined, { ...entry, hash: "0".repeat(64) })).toEqual({
      ok: false,
      reason: "bad-signature",
    });
    expect(await applyEntry(otherSpaceId, undefined, { ...entry, space: otherSpaceId })).toEqual({
      ok: false,
      reason: "bad-signature",
    });
    expect(
      await applyEntry(spaceId, undefined, {
        ...entry,
        change: { type: "open", owner: { ...entry.change.owner, username: "spoofed" } },
      }),
    ).toEqual({ ok: false, reason: "bad-signature" });
  });

  it.each([
    ["non-null successor", { successor: sam.id }],
    ["null key", { key: null }],
    ["key number != 1", { key: { number: 2, wrapped: { [alex.id]: encodeBase64(Uint8Array.of(1)) }, previous: null } }],
    [
      "non-null previous key",
      {
        key: {
          number: 1,
          wrapped: { [alex.id]: encodeBase64(Uint8Array.of(1)) },
          previous: encodeBase64(Uint8Array.of(2)),
        },
      },
    ],
    ["empty wrapped map", { key: { number: 1, wrapped: {}, previous: null } }],
    [
      "wrapped map missing owner",
      { key: { number: 1, wrapped: { [sam.id]: encodeBase64(Uint8Array.of(1)) }, previous: null } },
    ],
    [
      "wrapped map with extra recipient",
      {
        key: {
          number: 1,
          wrapped: { [alex.id]: encodeBase64(Uint8Array.of(1)), [sam.id]: encodeBase64(Uint8Array.of(2)) },
          previous: null,
        },
      },
    ],
  ])("refuses signed open entry with %s", async (_, overrides) => {
    const malformed = await signRawBody(openBody(alex, overrides), alex.keys.signing);
    expect(await applyEntry(spaceId, undefined, malformed)).toEqual({ ok: false, reason: "not-allowed" });
  });

  it("rejects invalid arguments to writeOpenEntry", async () => {
    await expect(writeOpenEntry("not-a-uuid", alex)).rejects.toThrow(RangeError);
    await expect(writeOpenEntry(spaceId, { ...alex, id: "bad-id" })).rejects.toThrow(RangeError);
    await expect(writeOpenEntry(spaceId, { ...alex, username: "Bad User" })).rejects.toThrow(RangeError);
  });

  it("round-trips wire entries through JSON and rejects malformed JSON or bytes", async () => {
    const { entry } = await writeOpenEntry(spaceId, alex);
    const wire = entryToWire(entry);
    expect(await parseEntry(JSON.parse(JSON.stringify(wire)))).toEqual(entry);

    const numbered = { ...entry, number: 1 };
    const numberedWire = numberedEntryToWire(numbered);
    expect(await parseNumberedEntry(JSON.parse(JSON.stringify(numberedWire)))).toEqual(numbered);

    expect(await parseEntry({ ...wire, extra: 1 })).toBeUndefined();
    expect(await parseEntry({ entry: "not-base64!", signature: wire.signature })).toBeUndefined();
    expect(await parseNumberedEntry({ ...numberedWire, number: 0 })).toBeUndefined();
    expect(await parseNumberedEntry({ ...numberedWire, number: 1.5 })).toBeUndefined();
    expect(await readEntry(Uint8Array.of(0xff, 0xfe), entry.signature)).toBeUndefined();
    expect(await readEntry(encodeUtf8("not json"), entry.signature)).toBeUndefined();
    expect(await readEntry(entry.bytes, new Uint8Array(16))).toBeUndefined();
    expect(
      await readEntry(
        encodeUtf8(
          JSON.stringify({ format: 2, space: spaceId, previous: null, change: {}, successor: null, key: null }),
        ),
        entry.signature,
      ),
    ).toBeUndefined();
    expect(
      await parseEntry({
        entry: encodeBase64(
          encodeUtf8(
            JSON.stringify({
              format: 1,
              space: spaceId,
              previous: null,
              change: { type: "open", owner: { id: alex.id, username: "BAD", signing: "", encryption: "" } },
              successor: null,
              key: null,
            }),
          ),
        ),
        signature: wire.signature,
      }),
    ).toBeUndefined();
  });
});

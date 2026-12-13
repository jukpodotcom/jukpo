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
  type KnownKeys,
  type UnverifiedMembershipEntry,
} from "./membership";
import { sealedPreviousKeyLength, wrappedSpaceKeyLength } from "./space-keys";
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

const knownKeys: KnownKeys = (userId) => {
  if (userId === alex.id) {
    return { signing: alex.keys.signing.publicKey, encryption: alex.keys.encryption.publicKey };
  }
  if (userId === sam.id) {
    return { signing: sam.keys.signing.publicKey, encryption: sam.keys.encryption.publicKey };
  }
  return undefined;
};

const dummyWrapped = encodeBase64(new Uint8Array(wrappedSpaceKeyLength));
const dummyPrevious = encodeBase64(new Uint8Array(sealedPreviousKeyLength));

async function signRawBody(body: object, signing: UserKeys["signing"]): Promise<UnverifiedMembershipEntry> {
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
    key: { number: 1, wrapped: { [owner.id]: dummyWrapped }, previous: null },
    ...overrides,
  };
}

describe("open membership entry", () => {
  it("creates, verifies against knownKeys, unwraps key 1, and checks write permission for the Owner", async () => {
    const { entry, key } = await writeOpenEntry(spaceId, alex);
    const applied = await applyEntry(spaceId, undefined, entry, knownKeys);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(applied.membership).toEqual({
      space: spaceId,
      owner: applied.signer,
      key: 1,
      head: entry.hash,
    });
    expect(canWrite(applied.membership, alex.id)).toBe(true);
    expect(canWrite(applied.membership, sam.id)).toBe(false);

    const keys = await openEntryKeys(spaceId, [{ entry: applied.entry, signer: applied.signer }], alex);
    expect(keys.get(1)).toEqual(key);

    // Another user cannot unwrap the owner's SpaceKey.
    const samKeys = await openEntryKeys(spaceId, [{ entry: applied.entry, signer: applied.signer }], sam);
    expect(samKeys.size).toBe(0);

    // Wrong signer or wrong space rejects the wrapped SpaceKey signature.
    const wrongSigner = { ...applied.signer, signing: sam.keys.signing.publicKey };
    expect((await openEntryKeys(spaceId, [{ entry: applied.entry, signer: wrongSigner }], alex)).size).toBe(0);
    expect((await openEntryKeys(otherSpaceId, [{ entry: applied.entry, signer: applied.signer }], alex)).size).toBe(0);
  });

  it("refuses untrusted or mismatched owner keys (key pinning)", async () => {
    const { entry } = await writeOpenEntry(spaceId, alex);

    expect(await applyEntry(spaceId, undefined, entry, () => undefined)).toEqual({
      ok: false,
      reason: "untrusted-user",
    });
    expect(
      await applyEntry(spaceId, undefined, entry, () => ({
        signing: sam.keys.signing.publicKey,
        encryption: alex.keys.encryption.publicKey,
      })),
    ).toEqual({ ok: false, reason: "untrusted-user" });
    expect(
      await applyEntry(spaceId, undefined, entry, () => ({
        signing: alex.keys.signing.publicKey,
        encryption: sam.keys.encryption.publicKey,
      })),
    ).toEqual({ ok: false, reason: "untrusted-user" });
  });

  it("refuses another space, out-of-order previous hash, duplicate open, and bad signature", async () => {
    const { entry } = await writeOpenEntry(spaceId, alex);
    const applied = await applyEntry(spaceId, undefined, entry, knownKeys);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(await applyEntry(otherSpaceId, undefined, entry, knownKeys)).toEqual({
      ok: false,
      reason: "another-space",
    });

    const outOfOrder = await signRawBody(openBody(alex, { previous: "a".repeat(64) }), alex.keys.signing);
    expect(await applyEntry(spaceId, undefined, outOfOrder, knownKeys)).toEqual({
      ok: false,
      reason: "out-of-order",
    });

    const duplicateOpen = await signRawBody(openBody(alex, { previous: entry.hash }), alex.keys.signing);
    expect(await applyEntry(spaceId, applied.membership, duplicateOpen, knownKeys)).toEqual({
      ok: false,
      reason: "not-allowed",
    });

    const flippedSig = entry.signature.slice();
    flippedSig[0] = (flippedSig[0] ?? 0) ^ 1;
    const tamperedSig = await readEntry(entry.bytes, flippedSig);
    expect(tamperedSig).toBeDefined();
    if (tamperedSig) {
      expect(await applyEntry(spaceId, undefined, tamperedSig, knownKeys)).toEqual({
        ok: false,
        reason: "bad-signature",
      });
    }

    const signedBySam = await signRawBody(openBody(alex), sam.keys.signing);
    expect(await applyEntry(spaceId, undefined, signedBySam, knownKeys)).toEqual({
      ok: false,
      reason: "bad-signature",
    });
  });

  it.each([
    ["non-null successor", { successor: sam.id }],
    ["null key", { key: null }],
    ["key number != 1", { key: { number: 2, wrapped: { [alex.id]: dummyWrapped }, previous: null } }],
    ["non-null previous key", { key: { number: 1, wrapped: { [alex.id]: dummyWrapped }, previous: dummyPrevious } }],
    ["empty wrapped map", { key: { number: 1, wrapped: {}, previous: null } }],
    ["wrapped map missing owner", { key: { number: 1, wrapped: { [sam.id]: dummyWrapped }, previous: null } }],
    [
      "wrapped map with extra recipient",
      { key: { number: 1, wrapped: { [alex.id]: dummyWrapped, [sam.id]: dummyWrapped }, previous: null } },
    ],
  ])("refuses signed open entry with %s", async (_, overrides) => {
    const malformed = await signRawBody(openBody(alex, overrides), alex.keys.signing);
    expect(await applyEntry(spaceId, undefined, malformed, knownKeys)).toEqual({ ok: false, reason: "not-allowed" });
  });

  it("rejects invalid arguments to writeOpenEntry", async () => {
    await expect(writeOpenEntry("not-a-uuid", alex)).rejects.toThrow(RangeError);
    await expect(writeOpenEntry(spaceId, { ...alex, id: "bad-id" })).rejects.toThrow(RangeError);
    await expect(writeOpenEntry(spaceId, { ...alex, username: "Bad User" })).rejects.toThrow(RangeError);
  });

  it("round-trips wire entries through JSON and rejects malformed JSON, key lengths, or bytes", async () => {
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

    // Rejects wrong-length wrapped or previous key blobs at the parse boundary.
    expect(
      await readEntry(
        encodeUtf8(
          JSON.stringify(
            openBody(alex, {
              key: { number: 1, wrapped: { [alex.id]: encodeBase64(Uint8Array.of(1)) }, previous: null },
            }),
          ),
        ),
        entry.signature,
      ),
    ).toBeUndefined();
    expect(
      await readEntry(
        encodeUtf8(
          JSON.stringify(
            openBody(alex, {
              key: { number: 1, wrapped: { [alex.id]: dummyWrapped }, previous: encodeBase64(Uint8Array.of(1)) },
            }),
          ),
        ),
        entry.signature,
      ),
    ).toBeUndefined();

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

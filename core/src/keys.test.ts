import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { concat, encodeUtf8, uint16BE, uint32BE } from "./bytes";
import { encrypt } from "./cipher";
import {
  isKeyNumber,
  newSpaceKey,
  openPreviousKey,
  parseSpaceKey,
  sealPreviousKey,
  unwrapSpaceKey,
  wrapSpaceKey,
} from "./space-keys";
import {
  deriveLoginKeys,
  deriveRecoveryKeys,
  exportUserKeys,
  importUserKeys,
  newSalt,
  newUserKeys,
  parseEncryptionKey,
  parseSalt,
  parseSigningKey,
  unwrapUserKeys,
  wrapUserKeys,
  type Salt,
} from "./user-keys";

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

function fixedSalt(): Salt {
  const salt = parseSalt(Uint8Array.from({ length: 16 }, (_, index) => index));
  if (salt === undefined) throw new Error("A 16-byte salt should parse");
  return salt;
}

const password = "correct horse battery staple";
const salt = fixedSalt();
const { authKey, keyEncryptionKey } = await deriveLoginKeys(password, salt);

describe("deriveLoginKeys", () => {
  it("derives pinned Argon2id and HKDF keys from a password and salt", () => {
    // Computed independently with Node Argon2id and HMAC-SHA256; changing these locks out existing accounts.
    expect(hex(authKey)).toBe("ba46ed38d9af33b0830ab9d7a11a151224ab0449a23108a91073aad6a3122ec7");
    expect(hex(keyEncryptionKey)).toBe("c8de920c3497784bcbc81d550857014b60b5d9c45f7efc8d8506a8e09d1acc17");
  });

  it("derives identical keys for composed and decomposed Unicode passwords", async () => {
    expect(await deriveLoginKeys("Caf\u00E9 au lait", salt)).toEqual(await deriveLoginKeys("Cafe\u0301 au lait", salt));
  });

  it("derives distinct keys for another password or salt", async () => {
    const otherPassword = await deriveLoginKeys("correct horse battery stapler", salt);
    const otherSalt = await deriveLoginKeys(password, await newSalt());
    for (const derived of [otherPassword, otherSalt]) {
      expect(derived.authKey).not.toEqual(authKey);
      expect(derived.keyEncryptionKey).not.toEqual(keyEncryptionKey);
    }
  });

  it.each(["pw\uD800", "pw\uDFFF", "\uDC00pw"])("refuses lone surrogate %j", async (malformed) => {
    await expect(deriveLoginKeys(malformed, salt)).rejects.toThrow(RangeError);
  });
});

describe("deriveRecoveryKeys", () => {
  const words = "amber anchor apple arrow aspen basil beacon birch bramble breeze brook cabin";

  it("derives the same keys regardless of numbering, casing, or punctuation", async () => {
    const shown = await deriveLoginKeys(words, salt);
    const pasted =
      "1. Amber, 2. anchor\n3. apple 4. arrow 5. aspen 6. basil\n" +
      "7. beacon 8. birch 9. bramble 10. breeze 11. brook 12. cabin";
    expect(await deriveRecoveryKeys(pasted, salt)).toEqual(shown);
  });

  it("derives distinct keys when a word changes", async () => {
    const other = await deriveRecoveryKeys(words.replace("cabin", "canyon"), salt);
    expect(other).not.toEqual(await deriveRecoveryKeys(words, salt));
  });

  it.each(["", "12345", "amber anchor", `${words} extra`])("rejects non-12-word recovery key %j", async (bad) => {
    await expect(deriveRecoveryKeys(bad, salt)).rejects.toThrow(RangeError);
  });
});

describe("synchronous key parsers and isKeyNumber", () => {
  it.each([0, 15, 17, 32])("parseSalt rejects %i bytes", (length) => {
    expect(parseSalt(new Uint8Array(length))).toBeUndefined();
  });

  it("parseSigningKey, parseEncryptionKey, and parseSpaceKey accept 32 bytes and reject other lengths", () => {
    const valid = new Uint8Array(32);
    expect(parseSigningKey(valid)).toEqual(valid);
    expect(parseEncryptionKey(valid)).toEqual(valid);
    expect(parseSpaceKey(valid)).toEqual(valid);
    for (const length of [0, 16, 31, 33, 64]) {
      expect(parseSigningKey(new Uint8Array(length))).toBeUndefined();
      expect(parseEncryptionKey(new Uint8Array(length))).toBeUndefined();
      expect(parseSpaceKey(new Uint8Array(length))).toBeUndefined();
    }
  });

  it("isKeyNumber accepts 1..2^32-1 and rejects invalid numbers", () => {
    expect(isKeyNumber(1)).toBe(true);
    expect(isKeyNumber(0xffff_ffff)).toBe(true);
    for (const bad of [-1, 0, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 32]) {
      expect(isKeyNumber(bad)).toBe(false);
    }
  });
});

describe("wrapUserKeys and unwrapUserKeys", () => {
  it("round-trips under any password's key-encryption key", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ unit: "binary" }), async (anyPassword) => {
        const keys = await newUserKeys();
        const derived = await deriveLoginKeys(anyPassword, salt);
        expect(
          await unwrapUserKeys(await wrapUserKeys(keys, derived.keyEncryptionKey), derived.keyEncryptionKey),
        ).toEqual(keys);
      }),
      { numRuns: 4 },
    );
  });

  it("rejects another password's key-encryption key", async () => {
    const wrapped = await wrapUserKeys(await newUserKeys(), keyEncryptionKey);
    const other = await deriveLoginKeys("correct horse battery stapler", salt);
    expect(await unwrapUserKeys(wrapped, other.keyEncryptionKey)).toBeUndefined();
  });

  it("rejects wrapped keys when any single byte is altered", async () => {
    const wrapped = await wrapUserKeys(await newUserKeys(), keyEncryptionKey);
    await fc.assert(
      fc.asyncProperty(fc.nat(wrapped.length - 1), fc.integer({ min: 1, max: 255 }), async (position, mask) => {
        const changed = wrapped.map((byte, index) => (index === position ? byte ^ mask : byte));
        expect(await unwrapUserKeys(changed, keyEncryptionKey)).toBeUndefined();
      }),
    );
  });

  it.each([0, 32, 63, 65, 96])("rejects %i secret bytes sealed under the valid key", async (length) => {
    const associatedData = concat(encodeUtf8("jukpo user keys\0"), Uint8Array.of(1));
    const sealed = await encrypt(new Uint8Array(length), associatedData, keyEncryptionKey);
    expect(await unwrapUserKeys(concat(Uint8Array.of(1), sealed), keyEncryptionKey)).toBeUndefined();
  });

  it.each([0, 1, 40])("rejects wrapped keys truncated to %i bytes", async (length) => {
    const wrapped = await wrapUserKeys(await newUserKeys(), keyEncryptionKey);
    expect(await unwrapUserKeys(wrapped.subarray(0, length), keyEncryptionKey)).toBeUndefined();
  });
});

describe("wrapSpaceKey and unwrapSpaceKey", () => {
  const space = "0b6c3f9e-2f0a-4c1e-9d6b-3a2f1e0d9c8b";

  it("unwraps a Space key wrapped for the recipient and signed by the sender", async () => {
    const [alex, sam, key] = await Promise.all([newUserKeys(), newUserKeys(), newSpaceKey()]);
    const wrapped = await wrapSpaceKey(key, { space, number: 1 }, alex.encryption.publicKey, sam.signing);
    expect(await unwrapSpaceKey(wrapped, { space, number: 1 }, alex, sam.signing.publicKey)).toEqual(key);
  });

  it("rejects wrong recipient, wrong signer, wrong key name, or altered bytes", async () => {
    const [alex, sam, key] = await Promise.all([newUserKeys(), newUserKeys(), newSpaceKey()]);
    const wrapped = await wrapSpaceKey(key, { space, number: 1 }, alex.encryption.publicKey, alex.signing);
    expect(await unwrapSpaceKey(wrapped, { space, number: 1 }, sam, alex.signing.publicKey)).toBeUndefined();
    expect(await unwrapSpaceKey(wrapped, { space, number: 1 }, alex, sam.signing.publicKey)).toBeUndefined();
    expect(await unwrapSpaceKey(wrapped, { space, number: 2 }, alex, alex.signing.publicKey)).toBeUndefined();
    const elsewhere = { space: space.replace("0b", "0c"), number: 1 };
    expect(await unwrapSpaceKey(wrapped, elsewhere, alex, alex.signing.publicKey)).toBeUndefined();
    for (const at of [0, 10, wrapped.length - 1]) {
      const changed = wrapped.slice();
      changed[at] = (changed[at] ?? 0) ^ 1;
      expect(await unwrapSpaceKey(changed, { space, number: 1 }, alex, alex.signing.publicKey)).toBeUndefined();
    }
  });

  it.each([0, 1, 64, 65])("rejects wrapped Space keys truncated to %i bytes", async (length) => {
    const [alex, key] = await Promise.all([newUserKeys(), newSpaceKey()]);
    const wrapped = await wrapSpaceKey(key, { space, number: 1 }, alex.encryption.publicKey, alex.signing);
    expect(
      await unwrapSpaceKey(wrapped.subarray(0, length), { space, number: 1 }, alex, alex.signing.publicKey),
    ).toBeUndefined();
  });

  it.each([0, -1, 1.5, 2 ** 32])("rejects invalid key number %d", async (number) => {
    const [alex, key] = await Promise.all([newUserKeys(), newSpaceKey()]);
    await expect(wrapSpaceKey(key, { space, number }, alex.encryption.publicKey, alex.signing)).rejects.toThrow(
      RangeError,
    );
    const wrapped = await wrapSpaceKey(key, { space, number: 1 }, alex.encryption.publicKey, alex.signing);
    expect(await unwrapSpaceKey(wrapped, { space, number }, alex, alex.signing.publicKey)).toBeUndefined();
  });

  it.each(["bad\uD800space", "x".repeat(0x1_0000)])("rejects invalid space name in wrap and unwrap", async (bad) => {
    const [alex, key] = await Promise.all([newUserKeys(), newSpaceKey()]);
    await expect(wrapSpaceKey(key, { space: bad, number: 1 }, alex.encryption.publicKey, alex.signing)).rejects.toThrow(
      RangeError,
    );
    const wrapped = await wrapSpaceKey(key, { space, number: 1 }, alex.encryption.publicKey, alex.signing);
    expect(await unwrapSpaceKey(wrapped, { space: bad, number: 1 }, alex, alex.signing.publicKey)).toBeUndefined();
  });
});

describe("sealPreviousKey and openPreviousKey", () => {
  const space = "0b6c3f9e-2f0a-4c1e-9d6b-3a2f1e0d9c8b";

  it("seals and opens an older Space key under its successor", async () => {
    const [k1, k2] = await Promise.all([newSpaceKey(), newSpaceKey()]);
    const sealed = await sealPreviousKey(k1, { space, number: 1 }, k2);
    expect(await openPreviousKey(sealed, { space, number: 1 }, k2)).toEqual(k1);
    expect(await openPreviousKey(sealed, { space, number: 2 }, k2)).toBeUndefined();
    expect(await openPreviousKey(sealed, { space: space.replace("0b", "0c"), number: 1 }, k2)).toBeUndefined();
    expect(await openPreviousKey(sealed, { space, number: 1 }, k1)).toBeUndefined();
  });

  it("rejects tampered, truncated, or wrong-length sealed previous keys", async () => {
    const [k1, k2] = await Promise.all([newSpaceKey(), newSpaceKey()]);
    const sealed = await sealPreviousKey(k1, { space, number: 1 }, k2);
    for (const at of [0, 1, sealed.length - 1]) {
      const changed = sealed.slice();
      changed[at] = (changed[at] ?? 0) ^ 1;
      expect(await openPreviousKey(changed, { space, number: 1 }, k2)).toBeUndefined();
    }
    for (const length of [0, 1, 40]) {
      expect(await openPreviousKey(sealed.subarray(0, length), { space, number: 1 }, k2)).toBeUndefined();
    }
    const spaceBytes = encodeUtf8(space);
    const aad = concat(
      encodeUtf8("jukpo previous key\0"),
      Uint8Array.of(1),
      uint32BE(1),
      uint16BE(spaceBytes.length),
      spaceBytes,
    );
    const wrongSize = concat(Uint8Array.of(1), await encrypt(new Uint8Array(16), aad, k2));
    expect(await openPreviousKey(wrongSize, { space, number: 1 }, k2)).toBeUndefined();
  });

  it.each([0, -1, 1.5, 2 ** 32])("rejects invalid key number %d", async (number) => {
    const [k1, k2] = await Promise.all([newSpaceKey(), newSpaceKey()]);
    await expect(sealPreviousKey(k1, { space, number }, k2)).rejects.toThrow(RangeError);
    const sealed = await sealPreviousKey(k1, { space, number: 1 }, k2);
    expect(await openPreviousKey(sealed, { space, number }, k2)).toBeUndefined();
  });

  it.each(["bad\uD800space", "x".repeat(0x1_0000)])("rejects invalid space name", async (bad) => {
    const [k1, k2] = await Promise.all([newSpaceKey(), newSpaceKey()]);
    await expect(sealPreviousKey(k1, { space: bad, number: 1 }, k2)).rejects.toThrow(RangeError);
    const sealed = await sealPreviousKey(k1, { space, number: 1 }, k2);
    expect(await openPreviousKey(sealed, { space: bad, number: 1 }, k2)).toBeUndefined();
  });
});

describe("importUserKeys", () => {
  it("round-trips exportUserKeys and rejects wrong lengths", async () => {
    const keys = await newUserKeys();
    const exported = await exportUserKeys(keys);
    expect(await importUserKeys(exported)).toEqual(keys);
    expect(await importUserKeys(exported.subarray(1))).toBeUndefined();
  });
});

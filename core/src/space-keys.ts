// Space key generation, signed member wrapping, and key-rotation history sealing.
import sodium from "libsodium-wrappers-sumo";
import { concat, encodeUtf8, hasLength, sized, uint16BE, uint32BE, type Bytes } from "./bytes";
import { decrypt, encrypt } from "./cipher";
import type { EncryptionPublicKey, SigningPublicKey, UserKeys } from "./user-keys";

export type SpaceKey = Bytes<"SpaceKey">;
export type KeyName = { space: string; number: number };

const keyLength = 32;
const wrapFormat = 1;

/** Byte length of a `wrapSpaceKey` output: 1-byte format + 64-byte Ed25519 signature + 48-byte seal + 32-byte key. */
export const wrappedSpaceKeyLength = 1 + 64 + 48 + keyLength;

/** Exact byte length of a `sealPreviousKey` output: 1-byte format + 24-byte nonce + 32-byte key + 16-byte tag. */
export const sealedPreviousKeyLength = 1 + 24 + keyLength + 16;

const spaceKeyPrefix = concat(encodeUtf8("jukpo space key\0"), Uint8Array.of(wrapFormat));
const previousKeyPrefix = concat(encodeUtf8("jukpo previous key\0"), Uint8Array.of(wrapFormat));

export function parseSpaceKey(bytes: Uint8Array): SpaceKey | undefined {
  return hasLength<"SpaceKey">(bytes, keyLength) ? bytes : undefined;
}

export function isKeyNumber(number: number): boolean {
  return Number.isInteger(number) && number >= 1 && number <= 0xffff_ffff;
}

export async function newSpaceKey(): Promise<SpaceKey> {
  await sodium.ready;
  return sized(sodium.crypto_aead_xchacha20poly1305_ietf_keygen(), keyLength);
}

/** Seals a Space key for `to` and signs the key name, recipient key, and ciphertext with `by`. */
export async function wrapSpaceKey(
  key: SpaceKey,
  name: KeyName,
  to: EncryptionPublicKey,
  by: UserKeys["signing"],
): Promise<Uint8Array> {
  await sodium.ready;
  const encoded = requireKeyName(name);
  const sealed = sodium.crypto_box_seal(key, to);
  const signature = sodium.crypto_sign_detached(spaceKeySigned(encoded, to, sealed), by.privateKey);
  return concat(Uint8Array.of(wrapFormat), signature, sealed);
}

/** Whether `wrapped` is a Space key wrap for `name` and recipient `to`, signed by `by`; needs no private key. */
export async function isSpaceKeyWrap(
  wrapped: Uint8Array,
  name: KeyName,
  to: EncryptionPublicKey,
  by: SigningPublicKey,
): Promise<boolean> {
  await sodium.ready;
  const signature = wrapped.subarray(1, 1 + sodium.crypto_sign_BYTES);
  const sealed = wrapped.subarray(1 + sodium.crypto_sign_BYTES);
  const encoded = encodeKeyName(name);
  if (wrapped[0] !== wrapFormat || signature.length !== sodium.crypto_sign_BYTES || encoded === undefined) {
    return false;
  }
  return sodium.crypto_sign_verify_detached(signature, spaceKeySigned(encoded, to, sealed), by);
}

/** Opens a wrapped Space key only when signed by `by` for `keys.encryption.publicKey` and `name`. */
export async function unwrapSpaceKey(
  wrapped: Uint8Array,
  name: KeyName,
  keys: UserKeys,
  by: SigningPublicKey,
): Promise<SpaceKey | undefined> {
  if (!(await isSpaceKeyWrap(wrapped, name, keys.encryption.publicKey, by))) return undefined;
  try {
    const sealed = wrapped.subarray(1 + sodium.crypto_sign_BYTES);
    const key = sodium.crypto_box_seal_open(sealed, keys.encryption.publicKey, keys.encryption.privateKey);
    const parsed = parseSpaceKey(key);
    if (parsed === undefined) sodium.memzero(key);
    return parsed;
  } catch {
    return undefined;
  }
}

/** Seals an older Space key under its successor so current Members can decrypt Space history. */
export async function sealPreviousKey(previous: SpaceKey, name: KeyName, under: SpaceKey): Promise<Uint8Array> {
  const encoded = requireKeyName(name);
  return concat(Uint8Array.of(wrapFormat), await encrypt(previous, concat(previousKeyPrefix, encoded), under));
}

/** Opens a previous Space key sealed under its successor; returns undefined on wrong key, format, or name. */
export async function openPreviousKey(
  sealed: Uint8Array,
  name: KeyName,
  under: SpaceKey,
): Promise<SpaceKey | undefined> {
  const encoded = encodeKeyName(name);
  if (sealed[0] !== wrapFormat || encoded === undefined) return undefined;
  const key = await decrypt(sealed.subarray(1), concat(previousKeyPrefix, encoded), under);
  if (key === undefined) return undefined;
  const parsed = parseSpaceKey(key);
  if (parsed === undefined) {
    await sodium.ready;
    sodium.memzero(key);
  }
  return parsed;
}

function encodeKeyName(name: KeyName): Uint8Array | undefined {
  if (!isKeyNumber(name.number) || !name.space.isWellFormed()) return undefined;
  const spaceBytes = encodeUtf8(name.space);
  if (spaceBytes.length > 0xffff) return undefined;
  return concat(uint32BE(name.number), uint16BE(spaceBytes.length), spaceBytes);
}

function requireKeyName(name: KeyName): Uint8Array {
  if (!isKeyNumber(name.number)) throw new RangeError(`A Space has no key ${name.number}`);
  const encoded = encodeKeyName(name);
  if (encoded === undefined) throw new RangeError("Invalid Space identifier");
  return encoded;
}

function spaceKeySigned(encodedName: Uint8Array, to: EncryptionPublicKey, sealed: Uint8Array): Uint8Array {
  return concat(spaceKeyPrefix, encodedName, to, sealed);
}

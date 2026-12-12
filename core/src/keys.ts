// User and Space keys plus pinned Argon2id and HKDF derivation. Callers rely on stable key output across releases.
import sodium from "libsodium-wrappers-sumo";
import { concat, encodeUtf8, uint16BE, uint32BE } from "./bytes";
import { decrypt, encrypt } from "./cipher";

declare const brand: unique symbol;
type Bytes<Name extends string> = Uint8Array & { readonly [brand]: Name };

export type Salt = Bytes<"Salt">;
export type AuthKey = Bytes<"AuthKey">;
export type KeyEncryptionKey = Bytes<"KeyEncryptionKey">;
export type SpaceKey = Bytes<"SpaceKey">;
export type SigningPublicKey = Bytes<"SigningPublicKey">;
export type EncryptionPublicKey = Bytes<"EncryptionPublicKey">;

export type UserKeys = {
  encryption: { publicKey: EncryptionPublicKey; privateKey: Uint8Array };
  signing: { publicKey: SigningPublicKey; privateKey: Uint8Array };
};

export type KeyName = { space: string; number: number };

// Pinned Argon2id parameters; changing them changes every User's derived keys.
const opsLimit = 3;
const memLimit = 64 * 1024 * 1024;
const saltLength = 16;
const keyLength = 32;
const wrapFormat = 1;

const wrapAssociatedData = concat(encodeUtf8("jukpo user keys\0"), Uint8Array.of(wrapFormat));
const spaceKeyPrefix = concat(encodeUtf8("jukpo space key\0"), Uint8Array.of(wrapFormat));
const previousKeyPrefix = concat(encodeUtf8("jukpo previous key\0"), Uint8Array.of(wrapFormat));

export function parseSalt(bytes: Uint8Array): Salt | undefined {
  return hasLength<"Salt">(bytes, saltLength) ? bytes : undefined;
}

export function parseSigningKey(bytes: Uint8Array): SigningPublicKey | undefined {
  return hasLength<"SigningPublicKey">(bytes, keyLength) ? bytes : undefined;
}

export function parseEncryptionKey(bytes: Uint8Array): EncryptionPublicKey | undefined {
  return hasLength<"EncryptionPublicKey">(bytes, keyLength) ? bytes : undefined;
}

export function isSpaceKey(bytes: Uint8Array): bytes is SpaceKey {
  return bytes.length === keyLength;
}

export function isKeyNumber(number: number): boolean {
  return Number.isInteger(number) && number >= 1 && number <= 0xffff_ffff;
}

export async function newSalt(): Promise<Salt> {
  await sodium.ready;
  return sized(sodium.randombytes_buf(saltLength), saltLength);
}

/** Derives login proof and key-encryption keys from a Password and Salt; rejects lone surrogates. */
export async function deriveLoginKeys(
  password: string,
  salt: Salt,
): Promise<{ authKey: AuthKey; keyEncryptionKey: KeyEncryptionKey }> {
  if (!password.isWellFormed()) throw new RangeError("A password cannot contain a lone surrogate");
  await sodium.ready;
  const normalized = password.normalize("NFC");
  const masterKey = sodium.crypto_pwhash(
    keyLength,
    normalized,
    salt,
    opsLimit,
    memLimit,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  );
  try {
    return {
      authKey: sized(expand(masterKey, "jukpo auth key"), keyLength),
      keyEncryptionKey: sized(expand(masterKey, "jukpo key-encryption key"), keyLength),
    };
  } finally {
    sodium.memzero(masterKey);
  }
}

/** Derives login and key-encryption keys from a 12-word Recovery key, ignoring punctuation and casing. */
export function deriveRecoveryKeys(
  recoveryKey: string,
  salt: Salt,
): Promise<{ authKey: AuthKey; keyEncryptionKey: KeyEncryptionKey }> {
  return deriveLoginKeys((recoveryKey.toLowerCase().match(/[a-z]+/g) ?? []).join(" "), salt);
}

export async function newUserKeys(): Promise<UserKeys> {
  await sodium.ready;
  const secrets = sodium.randombytes_buf(2 * keyLength);
  try {
    return userKeysFrom(secrets);
  } finally {
    sodium.memzero(secrets);
  }
}

/** Serializes private keys as X25519 secret followed by Ed25519 seed for secure local storage. */
export async function exportUserKeys(keys: UserKeys): Promise<Uint8Array> {
  await sodium.ready;
  const seed = sodium.crypto_sign_ed25519_sk_to_seed(keys.signing.privateKey);
  try {
    return concat(keys.encryption.privateKey, seed);
  } finally {
    sodium.memzero(seed);
  }
}

export async function importUserKeys(secrets: Uint8Array): Promise<UserKeys | undefined> {
  await sodium.ready;
  return secrets.length === 2 * keyLength ? userKeysFrom(secrets) : undefined;
}

export async function wrapUserKeys(keys: UserKeys, keyEncryptionKey: KeyEncryptionKey): Promise<Uint8Array> {
  const secrets = await exportUserKeys(keys);
  try {
    return concat(Uint8Array.of(wrapFormat), await encrypt(secrets, wrapAssociatedData, keyEncryptionKey));
  } finally {
    sodium.memzero(secrets);
  }
}

export async function unwrapUserKeys(
  wrapped: Uint8Array,
  keyEncryptionKey: KeyEncryptionKey,
): Promise<UserKeys | undefined> {
  await sodium.ready;
  if (wrapped[0] !== wrapFormat) return undefined;
  const secrets = await decrypt(wrapped.subarray(1), wrapAssociatedData, keyEncryptionKey);
  if (secrets === undefined) return undefined;
  try {
    return await importUserKeys(secrets);
  } finally {
    sodium.memzero(secrets);
  }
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
  if (!isKeyNumber(name.number)) throw new RangeError(`A Space has no key ${name.number}`);
  const sealed = sodium.crypto_box_seal(key, to);
  const signature = sodium.crypto_sign_detached(spaceKeySigned(name, to, sealed), by.privateKey);
  return concat(Uint8Array.of(wrapFormat), signature, sealed);
}

/** Opens a wrapped Space key only when signed by `by` for `keys.encryption.publicKey` and `name`. */
export async function unwrapSpaceKey(
  wrapped: Uint8Array,
  name: KeyName,
  keys: UserKeys,
  by: SigningPublicKey,
): Promise<SpaceKey | undefined> {
  await sodium.ready;
  const signature = wrapped.subarray(1, 1 + sodium.crypto_sign_BYTES);
  const sealed = wrapped.subarray(1 + sodium.crypto_sign_BYTES);
  if (wrapped[0] !== wrapFormat || signature.length !== sodium.crypto_sign_BYTES || !isKeyNumber(name.number)) {
    return undefined;
  }
  if (!sodium.crypto_sign_verify_detached(signature, spaceKeySigned(name, keys.encryption.publicKey, sealed), by)) {
    return undefined;
  }
  try {
    const key = sodium.crypto_box_seal_open(sealed, keys.encryption.publicKey, keys.encryption.privateKey);
    return hasLength<"SpaceKey">(key, keyLength) ? key : undefined;
  } catch {
    return undefined;
  }
}

/** Seals an older Space key under its successor so current Members can decrypt Space history. */
export async function sealPreviousKey(previous: SpaceKey, name: KeyName, under: SpaceKey): Promise<Uint8Array> {
  await sodium.ready;
  if (!isKeyNumber(name.number)) throw new RangeError(`A Space has no key ${name.number}`);
  return encrypt(previous, previousKeyContext(name), under);
}

export async function openPreviousKey(
  sealed: Uint8Array,
  name: KeyName,
  under: SpaceKey,
): Promise<SpaceKey | undefined> {
  await sodium.ready;
  if (!isKeyNumber(name.number)) return undefined;
  const key = await decrypt(sealed, previousKeyContext(name), under);
  return key && hasLength<"SpaceKey">(key, keyLength) ? key : undefined;
}

function spaceKeySigned({ space, number }: KeyName, to: EncryptionPublicKey, sealed: Uint8Array): Uint8Array {
  const spaceBytes = encodeUtf8(space);
  return concat(spaceKeyPrefix, uint32BE(number), uint16BE(spaceBytes.length), spaceBytes, to, sealed);
}

function previousKeyContext({ space, number }: KeyName): Uint8Array {
  const spaceBytes = encodeUtf8(space);
  return concat(previousKeyPrefix, uint32BE(number), uint16BE(spaceBytes.length), spaceBytes);
}

function expand(masterKey: Uint8Array, info: string): Uint8Array {
  return sodium.crypto_auth_hmacsha256(concat(encodeUtf8(info), Uint8Array.of(1)), masterKey);
}

function userKeysFrom(secrets: Uint8Array): UserKeys {
  const encryptionKey = secrets.slice(0, keyLength);
  const signingSeed = secrets.slice(keyLength);
  try {
    const signing = sodium.crypto_sign_seed_keypair(signingSeed);
    return {
      encryption: {
        publicKey: sized(sodium.crypto_scalarmult_base(encryptionKey), keyLength),
        privateKey: encryptionKey,
      },
      signing: {
        publicKey: sized(signing.publicKey, keyLength),
        privateKey: signing.privateKey,
      },
    };
  } finally {
    sodium.memzero(signingSeed);
  }
}

function hasLength<Name extends string>(bytes: Uint8Array, length: number): bytes is Bytes<Name> {
  return bytes.length === length;
}

function sized<Name extends string>(bytes: Uint8Array, length: number): Bytes<Name> {
  if (!hasLength<Name>(bytes, length)) throw new RangeError(`Expected ${length} bytes, got ${bytes.length}`);
  return bytes;
}

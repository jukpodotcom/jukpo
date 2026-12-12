// User identity keys and pinned Argon2id + HKDF derivation. Callers rely on stable key output across releases.
import sodium from "libsodium-wrappers-sumo";
import { concat, encodeUtf8, hasLength, sized, type Bytes } from "./bytes";
import { decrypt, encrypt } from "./cipher";

export type Salt = Bytes<"Salt">;
export type AuthKey = Bytes<"AuthKey">;
export type KeyEncryptionKey = Bytes<"KeyEncryptionKey">;
export type SigningPublicKey = Bytes<"SigningPublicKey">;
export type EncryptionPublicKey = Bytes<"EncryptionPublicKey">;

export type UserKeys = {
  encryption: { publicKey: EncryptionPublicKey; privateKey: Uint8Array };
  signing: { publicKey: SigningPublicKey; privateKey: Uint8Array };
};

// Pinned Argon2id parameters; changing them changes every User's derived keys.
const opsLimit = 3;
const memLimit = 64 * 1024 * 1024;
const saltLength = 16;
const keyLength = 32;
const recoveryWordCount = 12;
const wrapFormat = 1;

const wrapAssociatedData = concat(encodeUtf8("jukpo user keys\0"), Uint8Array.of(wrapFormat));

export function parseSalt(bytes: Uint8Array): Salt | undefined {
  return hasLength<"Salt">(bytes, saltLength) ? bytes : undefined;
}

export function parseSigningKey(bytes: Uint8Array): SigningPublicKey | undefined {
  return hasLength<"SigningPublicKey">(bytes, keyLength) ? bytes : undefined;
}

export function parseEncryptionKey(bytes: Uint8Array): EncryptionPublicKey | undefined {
  return hasLength<"EncryptionPublicKey">(bytes, keyLength) ? bytes : undefined;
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

/** Derives keys from a 12-word Recovery key, ignoring punctuation and casing; rejects other word counts. */
export async function deriveRecoveryKeys(
  recoveryKey: string,
  salt: Salt,
): Promise<{ authKey: AuthKey; keyEncryptionKey: KeyEncryptionKey }> {
  const words = recoveryKey.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length !== recoveryWordCount) {
    throw new RangeError(`A recovery key must contain ${recoveryWordCount} words, got ${words.length}`);
  }
  return deriveLoginKeys(words.join(" "), salt);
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

/** Serializes a User's private keys into an opaque byte blob accepted by `importUserKeys`. */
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

/** Encrypts a User's private keys under `keyEncryptionKey` in a versioned envelope. */
export async function wrapUserKeys(keys: UserKeys, keyEncryptionKey: KeyEncryptionKey): Promise<Uint8Array> {
  const secrets = await exportUserKeys(keys);
  try {
    return concat(Uint8Array.of(wrapFormat), await encrypt(secrets, wrapAssociatedData, keyEncryptionKey));
  } finally {
    sodium.memzero(secrets);
  }
}

/** Opens a wrapped User key envelope; returns undefined on wrong key, unknown format, or tampering. */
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

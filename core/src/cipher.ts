// Symmetric AEAD using XChaCha20-Poly1305 with a 24-byte random nonce prefixed to each ciphertext.
import sodium from "libsodium-wrappers-sumo";
import { concat } from "./bytes";

/** Bytes `encrypt` adds to its plaintext: the 24-byte XChaCha20 nonce and the 16-byte Poly1305 tag. */
export const sealOverheadBytes = 24 + 16;

/** Encrypts `plaintext` under `key` with `associatedData`, prefixing a fresh 24-byte random nonce. */
export async function encrypt(plaintext: Uint8Array, associatedData: Uint8Array, key: Uint8Array): Promise<Uint8Array> {
  await sodium.ready;
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  return concat(nonce, sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, associatedData, null, nonce, key));
}

/** Returns plaintext only when `key` and `associatedData` match and no byte has changed. */
export async function decrypt(
  sealed: Uint8Array,
  associatedData: Uint8Array,
  key: Uint8Array,
): Promise<Uint8Array | undefined> {
  await sodium.ready;
  const nonceLength = sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
  if (sealed.length < nonceLength + sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES) return undefined;
  const nonce = sealed.subarray(0, nonceLength);
  const ciphertext = sealed.subarray(nonceLength);
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, ciphertext, associatedData, nonce, key);
  } catch {
    return undefined;
  }
}

// Pure ES2024 binary framing, branded byte lengths, UTF-8 encoding, and strict RFC 4648 base64.
import { base64, utf8 } from "@scure/base";

declare const brand: unique symbol;
export type Bytes<Name extends string> = Uint8Array & { readonly [brand]: Name };

export function hasLength<Name extends string>(bytes: Uint8Array, length: number): bytes is Bytes<Name> {
  return bytes.length === length;
}

export function sized<Name extends string>(bytes: Uint8Array, length: number): Bytes<Name> {
  if (!hasLength<Name>(bytes, length)) throw new RangeError(`Expected ${length} bytes, got ${bytes.length}`);
  return bytes;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

export function uint16BE(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
    throw new RangeError(`Expected a 16-bit unsigned integer, got ${value}`);
  }
  const bytes = new Uint8Array(2);
  new DataView(bytes.buffer).setUint16(0, value);
  return bytes;
}

export function uint32BE(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff) {
    throw new RangeError(`Expected a 32-bit unsigned integer, got ${value}`);
  }
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

export function uint64BE(value: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Expected a non-negative safe integer, got ${value}`);
  }
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(value));
  return bytes;
}

/** Encodes a well-formed UTF-16 string to UTF-8 bytes; rejects lone surrogates with a RangeError. */
export function encodeUtf8(text: string): Uint8Array {
  if (!text.isWellFormed()) throw new RangeError("Text cannot contain a lone surrogate");
  return utf8.decode(text);
}

/** Decodes strict UTF-8 bytes to a string; returns undefined on malformed byte sequences. */
export function decodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return utf8.encode(bytes);
  } catch {
    return undefined;
  }
}

/** Encodes bytes to standard RFC 4648 base64 with `=` padding. */
export function encodeBase64(bytes: Uint8Array): string {
  return base64.encode(bytes);
}

/** Decodes canonical RFC 4648 base64; returns undefined for invalid characters, bad padding, or non-zero pad bits. */
export function decodeBase64(text: string): Uint8Array | undefined {
  try {
    const bytes = base64.decode(text);
    return base64.encode(bytes) === text ? bytes : undefined;
  } catch {
    return undefined;
  }
}

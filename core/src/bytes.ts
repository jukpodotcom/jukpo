// Pure ES2024 binary framing, UTF-8 encoding, and strict RFC 4648 base64 with no platform globals.

const base64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const base64Values = new Int16Array(128).fill(-1);
for (let i = 0; i < base64Alphabet.length; i++) {
  base64Values[base64Alphabet.charCodeAt(i)] = i;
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

/** Encodes a well-formed UTF-16 string to UTF-8 bytes; rejects lone surrogates with a RangeError. */
export function encodeUtf8(text: string): Uint8Array {
  if (!text.isWellFormed()) throw new RangeError("Text cannot contain a lone surrogate");
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i);
    if (code === undefined) break;
    if (code <= 0x7f) {
      out.push(code);
    } else if (code <= 0x7ff) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      i++;
    }
  }
  return Uint8Array.from(out);
}

/** Encodes bytes to standard RFC 4648 base64 with `=` padding. */
export function encodeBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = has2 ? (bytes[i + 2] ?? 0) : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out +=
      (base64Alphabet[(triple >> 18) & 0x3f] ?? "") +
      (base64Alphabet[(triple >> 12) & 0x3f] ?? "") +
      (has1 ? (base64Alphabet[(triple >> 6) & 0x3f] ?? "") : "=") +
      (has2 ? (base64Alphabet[triple & 0x3f] ?? "") : "=");
  }
  return out;
}

/** Decodes canonical RFC 4648 base64; returns undefined for invalid characters, bad padding, or non-zero pad bits. */
export function decodeBase64(text: string): Uint8Array | undefined {
  if (text.length === 0) return new Uint8Array();
  if (text.length % 4 !== 0) return undefined;

  const pad = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const outputLength = (text.length / 4) * 3 - pad;
  const out = new Uint8Array(outputLength);
  let write = 0;

  for (let i = 0; i < text.length; i += 4) {
    const isLast = i + 4 === text.length;
    const v0 = base64Value(text, i);
    const v1 = base64Value(text, i + 1);
    const v2 = isLast && pad === 2 ? 0 : base64Value(text, i + 2);
    const v3 = isLast && pad >= 1 ? 0 : base64Value(text, i + 3);
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return undefined;

    if (isLast && pad === 2 && (v1 & 0x0f) !== 0) return undefined;
    if (isLast && pad === 1 && (v2 & 0x03) !== 0) return undefined;

    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[write++] = (triple >> 16) & 0xff;
    if (write < outputLength) out[write++] = (triple >> 8) & 0xff;
    if (write < outputLength) out[write++] = triple & 0xff;
  }

  return out;
}

function base64Value(text: string, index: number): number {
  const code = text.charCodeAt(index);
  return code < 128 ? (base64Values[code] ?? -1) : -1;
}

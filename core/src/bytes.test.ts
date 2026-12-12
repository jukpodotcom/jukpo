import fc from "fast-check";
import sodium from "libsodium-wrappers-sumo";
import { describe, expect, it } from "vitest";
import { concat, decodeBase64, decodeUtf8, encodeBase64, encodeUtf8, uint16BE, uint32BE, uint64BE } from "./bytes";

await sodium.ready;

describe("bytes", () => {
  it("concatenates slices in order", () => {
    expect(concat(Uint8Array.of(1, 2), new Uint8Array(), Uint8Array.of(3))).toEqual(Uint8Array.of(1, 2, 3));
  });

  it("encodes 16-bit, 32-bit, and 64-bit big-endian integers and rejects out-of-range values", () => {
    expect(uint16BE(0x1234)).toEqual(Uint8Array.of(0x12, 0x34));
    expect(uint32BE(0x1234_5678)).toEqual(Uint8Array.of(0x12, 0x34, 0x56, 0x78));
    expect(uint64BE(0x1_0000_0001)).toEqual(Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 1));
    expect(() => uint16BE(-1)).toThrow(RangeError);
    expect(() => uint16BE(0x1_0000)).toThrow(RangeError);
    expect(() => uint32BE(-1)).toThrow(RangeError);
    expect(() => uint32BE(0x1_0000_0000)).toThrow(RangeError);
    expect(() => uint64BE(-1)).toThrow(RangeError);
    expect(() => uint64BE(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
    expect(() => uint64BE(1.5)).toThrow(RangeError);
  });

  it("decodes valid UTF-8 and rejects malformed sequences", () => {
    expect(decodeUtf8(encodeUtf8("hello 🚀"))).toBe("hello 🚀");
    expect(decodeUtf8(Uint8Array.of(0xff, 0xfe))).toBeUndefined();
  });

  it("matches libsodium UTF-8 byte output for arbitrary well-formed strings", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary" }), (text) => {
        expect(encodeUtf8(text)).toEqual(sodium.from_string(text));
      }),
    );
  });

  it.each(["a\uD800", "\uDC00b"])("rejects lone surrogate %j", (malformed) => {
    expect(() => encodeUtf8(malformed)).toThrow(RangeError);
  });

  it("round-trips and matches libsodium RFC 4648 base64 for arbitrary byte arrays", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 256 }), (bytes) => {
        const encoded = encodeBase64(bytes);
        expect(encoded).toBe(sodium.to_base64(bytes, sodium.base64_variants.ORIGINAL));
        expect(decodeBase64(encoded)).toEqual(bytes);
      }),
    );
  });

  it.each([
    "A",
    "AA",
    "AAA",
    "AA=A",
    "AA==AAAA",
    "AA==AA==",
    "====",
    "A===",
    "AB==",
    "AAB=",
    "AA\nA",
    "AA A",
    "AA-_",
    "é===",
  ])("rejects invalid or non-canonical base64 %j", (bad) => {
    expect(decodeBase64(bad)).toBeUndefined();
  });
});

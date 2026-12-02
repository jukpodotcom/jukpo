import { describe, expect, it } from "vitest";
import { byteLength, hashText, isHash, sha256Hex } from "./sha256";

describe("sha256", () => {
  it("matches the published vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
    expect(sha256Hex("a".repeat(1_000_000))).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
  });

  it("hashes UTF-8 bytes: multi-byte characters and surrogate pairs", () => {
    expect(sha256Hex("héllo")).toBe("3c48591d8d098a4538f5e013dfcf406e948eac4d3277b10bf614e295d6068179");
    expect(sha256Hex("é")).toBe("4a99557e4033c3539de2eb65472017cad5f9557f7a0625a09f1c3f6e2ba69c4c");
    expect(sha256Hex("😀 a")).toBe("e94da33053c1dc7ddde301e6af07158801c3d733b5ceba45e020ccd6e9997474");
  });

  it("names a file by the first 128 bits", () => {
    expect(hashText("abc")).toBe("ba7816bf8f01cfea414140de5dae2223");
    expect(isHash(hashText("x"))).toBe(true);
    expect(isHash("ba7816bf8f01cfea414140de5dae222")).toBe(false);
    expect(isHash("BA7816BF8F01CFEA414140DE5DAE2223")).toBe(false);
  });

  it("counts a text's UTF-8 bytes as a file's size does", () => {
    expect([
      byteLength(""),
      byteLength("a"),
      byteLength("é"),
      byteLength("€"),
      byteLength("😀"),
      byteLength("a😀é"),
      byteLength("\ud800"),
      byteLength("\ud800a"),
    ]).toEqual([0, 1, 2, 3, 4, 7, 3, 4]);
  });
});

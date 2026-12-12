import { encodeBase64 } from "@jukpo/core";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { bytesOf, clientAddress, networkBucket, parseTrustedProxies } from "./wire";

describe("bytesOf", () => {
  it("decodes valid canonical base64 up to 1024 bytes and rejects empty, oversized, or non-canonical input", () => {
    const sample = Uint8Array.of(1, 2, 3, 4);
    expect(bytesOf(encodeBase64(sample))).toEqual(sample);
    expect(bytesOf(encodeBase64(new Uint8Array(1024)))).toHaveLength(1024);
    expect(bytesOf("")).toBeUndefined();
    expect(bytesOf(encodeBase64(new Uint8Array(1025)))).toBeUndefined();
    expect(bytesOf("AB==")).toBeUndefined();
    expect(bytesOf("not base64!")).toBeUndefined();
  });
});

describe("clientAddress and trusted proxies", () => {
  async function extract(
    remoteAddress: string,
    forwardedFor: string | undefined,
    trustedRaw: string | undefined,
  ): Promise<string> {
    const app = new Hono();
    const trusted = parseTrustedProxies(trustedRaw);
    app.get("/ip", (c) => c.text(clientAddress(c, trusted)));
    const headers = forwardedFor === undefined ? undefined : { "x-forwarded-for": forwardedFor };
    const res = await app.request("/ip", { headers }, { incoming: { socket: { remoteAddress } } });
    return res.text();
  }

  it("ignores X-Forwarded-For when no trusted proxy is configured", async () => {
    expect(await extract("203.0.113.5", "198.51.100.1", undefined)).toBe("203.0.113.5");
    expect(await extract("::ffff:127.0.0.1", "198.51.100.1", "")).toBe("127.0.0.1");
  });

  it("extracts the right-most untrusted hop when behind a trusted proxy", async () => {
    expect(await extract("::ffff:127.0.0.1", "198.51.100.9", "127.0.0.1")).toBe("198.51.100.9");
    // Client spoofed the left-most entry; the proxy appended the real client IP on the right.
    expect(await extract("127.0.0.1", "1.2.3.4, 198.51.100.9", "127.0.0.1")).toBe("198.51.100.9");
    expect(await extract("10.0.0.2", "198.51.100.9, 10.0.0.1", "10.0.0.1, 10.0.0.2")).toBe("198.51.100.9");
    expect(await extract("203.0.113.5", "198.51.100.9", "127.0.0.1")).toBe("203.0.113.5");
  });
});

describe("networkBucket", () => {
  it("keeps IPv4 exact, unwraps IPv4-mapped IPv6, and buckets IPv6 to /64", () => {
    expect(networkBucket("203.0.113.5")).toBe("203.0.113.5");
    expect(networkBucket("::ffff:203.0.113.5")).toBe("203.0.113.5");
    expect(networkBucket("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:0db8:0001:0002::/64");
    expect(networkBucket("2001:0db8:0001:0002::1")).toBe("2001:0db8:0001:0002::/64");
    expect(networkBucket("::1")).toBe("0000:0000:0000:0000::/64");
  });
});

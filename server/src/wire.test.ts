import { encodeBase64, parseLoginBody, parseRefusal } from "@jukpo/core";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { bodyOf, bytesOf, clientAddress, networkBucket, parseTrustedProxies, refuse } from "./wire";

describe("bodyOf and refuse", () => {
  it("accepts exact string JSON bodies and rejects malformed, extra, or non-JSON bodies", async () => {
    const app = new Hono();
    app.post("/login", async (c) => {
      const body = await bodyOf(c, parseLoginBody);
      if (body === undefined) return refuse(c, "bad-request");
      return c.json(body);
    });

    const ok = await app.request("/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "alex", proof: "abc" }),
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ username: "alex", proof: "abc" });

    const extra = await app.request("/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "alex", proof: "abc", extra: "1" }),
    });
    expect(extra.status).toBe(400);
    expect(parseRefusal(await extra.json())?.error).toBe("bad-request");

    const invalidJson = await app.request("/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{bad",
    });
    expect(invalidJson.status).toBe(400);
  });

  it("includes retryAfter in refusal responses when provided", async () => {
    const app = new Hono();
    app.get("/wait", (c) => refuse(c, "too-many-tries", 15));
    const res = await app.request("/wait");
    expect(res.status).toBe(429);
    expect(parseRefusal(await res.json())).toEqual({
      error: "too-many-tries",
      message: "Too many wrong tries. Wait, then try again.",
      retryAfter: 15,
    });
  });
});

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

describe("parseTrustedProxies", () => {
  it("canonicalizes IPv4 and IPv6 entries and rejects invalid entries", () => {
    const trusted = parseTrustedProxies(" 127.0.0.1 , 2001:0db8::1 , ::ffff:10.0.0.1 , fe80::1%eth-0 ");
    expect(trusted.has("127.0.0.1")).toBe(true);
    expect(trusted.has("10.0.0.1")).toBe(true);
    expect(trusted.has("2001:0db8:0000:0000:0000:0000:0000:0001")).toBe(true);
    expect(trusted.has("fe80:0000:0000:0000:0000:0000:0000:0001")).toBe(true);
    expect(() => parseTrustedProxies("10.0.0.0/8")).toThrow(RangeError);
    expect(() => parseTrustedProxies("127.0.0.1%eth0")).toThrow(RangeError);
    expect(() => parseTrustedProxies("fe80::1%")).toThrow(RangeError);
    expect(() => parseTrustedProxies("not-an-ip")).toThrow(RangeError);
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

  it("extracts the right-most untrusted hop and stops at non-IP tokens", async () => {
    expect(await extract("::ffff:127.0.0.1", "198.51.100.9", "127.0.0.1")).toBe("198.51.100.9");
    expect(await extract("127.0.0.1", "1.2.3.4, 198.51.100.9", "127.0.0.1")).toBe("198.51.100.9");
    expect(await extract("10.0.0.2", "198.51.100.9, 10.0.0.1", "10.0.0.1, 10.0.0.2")).toBe("198.51.100.9");
    expect(await extract("203.0.113.5", "198.51.100.9", "127.0.0.1")).toBe("203.0.113.5");
    // Non-IP hop stops traversal so an attacker cannot spoof entries to its left.
    expect(await extract("127.0.0.1", "1.2.3.4, unknown", "127.0.0.1")).toBe("127.0.0.1");
    expect(await extract("10.0.0.2", "1.2.3.4, unknown, 10.0.0.1", "10.0.0.1, 10.0.0.2")).toBe("10.0.0.1");
    // All-trusted chain returns the left-most trusted hop.
    expect(await extract("10.0.0.2", "10.0.0.1", "10.0.0.1, 10.0.0.2")).toBe("10.0.0.1");
    // Canonical IPv6 proxy matching across compressed/expanded forms.
    expect(await extract("2001:db8::1", "198.51.100.9", "2001:0db8:0000:0000::1")).toBe("198.51.100.9");
  });
});

describe("networkBucket", () => {
  it("keeps IPv4 exact, unwraps dotted and hex IPv4-mapped IPv6, and buckets IPv6 to /64", () => {
    expect(networkBucket("203.0.113.5")).toBe("203.0.113.5");
    expect(networkBucket("::ffff:203.0.113.5")).toBe("203.0.113.5");
    expect(networkBucket("0:0:0:0:0:ffff:203.0.113.5")).toBe("203.0.113.5");
    expect(networkBucket("::ffff:7f00:1")).toBe("127.0.0.1");
    expect(networkBucket("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:0db8:0001:0002::/64");
    expect(networkBucket("2001:0db8:0001:0002::1")).toBe("2001:0db8:0001:0002::/64");
    expect(networkBucket("2001:db8:1:2:3:4:192.0.2.1")).toBe("2001:0db8:0001:0002::/64");
    expect(networkBucket("::1")).toBe("0000:0000:0000:0000::/64");
  });
});

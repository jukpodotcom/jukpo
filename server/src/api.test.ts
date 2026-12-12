import { PROTOCOL_HEADER, PROTOCOL_VERSION, parseRefusal } from "@jukpo/core";
import { describe, expect } from "vitest";
import { createApi } from "./api";
import { createLogger } from "./log";
import { test } from "./test-app";
import { Refused } from "./wire";

describe("server HTTP shell", () => {
  test("GET /health checks Postgres without requiring the protocol header (S2)", async ({ server }) => {
    const res = await server.request("/health", { protocol: null });
    expect(res.status).toBe(200);
    expect(res.headers.get(PROTOCOL_HEADER)).toBe(String(PROTOCOL_VERSION));
    expect(await res.json()).toEqual({ ok: true });
  });

  test("GET /health returns 503 when Postgres is unreachable (S2)", async ({ connect }) => {
    const closed = connect();
    await closed.end();
    const api = createApi({ sql: closed });
    const res = await api.request("/health");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
  });

  test("GET /health returns 503 when the database check times out (S2)", async ({ sql }) => {
    const timedApi = createApi({ sql, healthTimeoutMs: 0 });
    const res = await timedApi.request("/health");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
  });

  test("enforces Jukpo-Protocol version on non-health routes (S1)", async ({ server }) => {
    for (const protocol of [null, "", "abc", "-1"]) {
      const missing = await server.request("/missing", { protocol });
      expect(missing.status).toBe(400);
      expect(parseRefusal(await missing.json())?.error).toBe("protocol-missing");
    }

    const oldApp = await server.request("/missing", { protocol: "0" });
    expect(oldApp.status).toBe(426);
    expect(parseRefusal(await oldApp.json())?.error).toBe("app-too-old");

    const oldServer = await server.request("/missing", { protocol: String(PROTOCOL_VERSION + 1) });
    expect(oldServer.status).toBe(426);
    expect(parseRefusal(await oldServer.json())?.error).toBe("server-too-old");

    const current = await server.request("/missing");
    expect(current.status).toBe(404);
  });

  test("converts thrown Refused errors into typed refusal responses", async ({ sql }) => {
    const api = createApi({ sql });
    api.get("/rate-limited", () => {
      throw new Refused("too-many-tries", 30);
    });
    const res = await api.request("/rate-limited", {
      headers: { [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
    });
    expect(res.status).toBe(429);
    expect(parseRefusal(await res.json())).toEqual({
      error: "too-many-tries",
      message: "Too many wrong tries. Wait, then try again.",
      retryAfter: 30,
    });
  });

  test("logs structured JSON requests and returns structured 500 JSON on unexpected errors", async ({ sql }) => {
    const lines: string[] = [];
    const api = createApi({ sql, log: createLogger((line) => lines.push(line)) });
    api.get("/boom", () => {
      throw new Error("secret stack details");
    });

    const res = await api.request("/boom", { headers: { [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) } });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal", message: "Internal server error." });
    expect(lines.some((line) => line.includes('"event":"http_error"') && line.includes("secret stack details"))).toBe(
      true,
    );
    expect(lines.some((line) => line.includes('"event":"http_request"') && line.includes('"status":500'))).toBe(true);
  });

  test("enforces the default 64 KB body limit", async ({ server }) => {
    const res = await server.request("/missing", {
      method: "POST",
      body: { data: "x".repeat(70 * 1024) },
    });
    expect(res.status).toBe(400);
    expect(parseRefusal(await res.json())?.error).toBe("bad-request");
  });

  test("atOnce releases concurrent transactions together", async ({ sql, connect, server }) => {
    await sql`create table counter (id integer primary key, n integer not null)`;
    await sql`insert into counter (id, n) values (1, 0)`;

    const c1 = connect();
    const c2 = connect();
    const results = await server.atOnce("counter", [
      () => c1`update counter set n = n + 1 where id = 1 returning n`.then((rows) => rows[0]?.n),
      () => c2`update counter set n = n + 1 where id = 1 returning n`.then((rows) => rows[0]?.n),
    ]);

    expect(results.sort()).toEqual([1, 2]);
  });

  test("answers CORS preflight and exposes Jukpo-Protocol for mobile WebView clients", async ({ server }) => {
    const preflight = await server.request("/server", {
      method: "OPTIONS",
      protocol: null,
      headers: {
        origin: "https://localhost",
        "access-control-request-method": "GET",
        "access-control-request-headers": "Jukpo-Protocol, Authorization",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
    expect(preflight.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("jukpo-protocol");

    const actual = await server.request("/server", {
      headers: { origin: "https://localhost" },
    });
    expect(actual.headers.get("access-control-allow-origin")).toBe("*");
    expect(actual.headers.get("access-control-expose-headers")?.toLowerCase()).toContain("jukpo-protocol");
  });
});

import { parseRefusal, parseServerAnswer, parseSessionAnswer } from "@jukpo/core";
import { describe, expect } from "vitest";
import { createTestServer, makeNewUserBody, test } from "./test-app";
import { parseTrustedProxies } from "./wire";

describe("server setup", () => {
  test("reports new before setup and ready with server name after setup (S4 to S8, S12)", async ({ server }) => {
    const before = await server.request("/server");
    expect(before.status).toBe(200);
    expect(parseServerAnswer(await before.json())).toEqual({ state: "new" });

    const code = await server.setupCode();
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    expect(await server.setupCode()).toBe(code);

    const wrong = await server.request("/setup/check", { method: "POST", body: { setupCode: "AAAA-AAAA" } });
    expect(wrong.status).toBe(403);
    expect(parseRefusal(await wrong.json())?.error).toBe("wrong-setup-code");

    // Case, dashes, and spaces are ignored (S5).
    const messy = ` ${code?.toLowerCase().replace("-", "  ")} `;
    const right = await server.request("/setup/check", { method: "POST", body: { setupCode: messy } });
    expect(right.status).toBe(204);

    // Blank server name is refused (S8).
    const blankName = await server.request("/setup", {
      method: "POST",
      body: { setupCode: messy, serverName: "   ", ...makeNewUserBody("alex", " Alex ") },
    });
    expect(blankName.status).toBe(400);

    const setup = await server.request("/setup", {
      method: "POST",
      body: { setupCode: messy, serverName: " The House ", ...makeNewUserBody("alex", " Alex ") },
    });
    expect(setup.status).toBe(200);
    const session = parseSessionAnswer(await setup.json());
    expect(session?.serverName).toBe("The House");
    expect(session?.displayName).toBe("Alex");
    expect(session?.role).toBe("admin");

    expect(await server.setupCode()).toBeUndefined();

    const after = await server.request("/server");
    expect(parseServerAnswer(await after.json())).toEqual({ state: "ready", name: "The House" });

    const reuse = await server.request("/setup", {
      method: "POST",
      body: { setupCode: code ?? "", serverName: "Other", ...makeNewUserBody("sam") },
    });
    expect(reuse.status).toBe(403);
    expect(parseRefusal(await reuse.json())?.error).toBe("wrong-setup-code");
  });

  test("only one of two concurrent setup requests consumes the Setup code (S6)", async ({ server }) => {
    const code = (await server.setupCode()) ?? "";
    const [first, second] = await server.atOnce("server", [
      () =>
        server.request("/setup", {
          method: "POST",
          body: { setupCode: code, serverName: "One", ...makeNewUserBody("alex") },
        }),
      () =>
        server.request("/setup", {
          method: "POST",
          body: { setupCode: code, serverName: "Two", ...makeNewUserBody("sam") },
        }),
    ]);

    const statuses = [first?.status, second?.status].sort();
    expect(statuses).toEqual([200, 403]);
  });

  test("rate-limits setup guesses per client network honoring trusted proxies (I10)", async ({ sql, connect }) => {
    const proxied = await createTestServer(sql, connect, parseTrustedProxies("127.0.0.1"));
    await proxied.setupCode();

    for (let i = 0; i < 20; i++) {
      const res = await proxied.request("/setup/check", {
        method: "POST",
        body: { setupCode: "AAAA-AAAA" },
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "198.51.100.10" },
      });
      expect(res.status).toBe(403);
    }

    const throttled = await proxied.request("/setup/check", {
      method: "POST",
      body: { setupCode: "AAAA-AAAA" },
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "198.51.100.10" },
    });
    expect(throttled.status).toBe(429);
    expect(parseRefusal(await throttled.json())?.retryAfter).toBe(2);

    // A different client behind the same trusted proxy has its own bucket.
    const otherClient = await proxied.request("/setup/check", {
      method: "POST",
      body: { setupCode: "AAAA-AAAA" },
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "198.51.100.11" },
    });
    expect(otherClient.status).toBe(403);
  });
});

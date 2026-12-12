import { randomBytes } from "node:crypto";
import { encodeBase64, parseRefusal, parseServerAnswer, parseSessionAnswer } from "@jukpo/core";
import { describe, expect } from "vitest";
import { createTestServer, makeNewUserBody, test } from "./test-app";
import { parseTrustedProxies } from "./wire";

describe("server setup", () => {
  test("refuses auth endpoints before setup, then sets up once (S4 to S8, S12)", async ({ server }) => {
    const before = await server.request("/server");
    expect(before.status).toBe(200);
    expect(parseServerAnswer(await before.json())).toEqual({ state: "new" });

    // S7: before setup completes, auth lookups and login/recovery/reset fail with unknown-user.
    const preSalt = await server.request("/users/alex/salt");
    expect(preSalt.status).toBe(404);
    expect(parseRefusal(await preSalt.json())?.error).toBe("unknown-user");

    const proof = encodeBase64(randomBytes(32));
    const preLogin = await server.request("/login", { method: "POST", body: { username: "alex", proof } });
    expect(preLogin.status).toBe(404);
    expect(parseRefusal(await preLogin.json())?.error).toBe("unknown-user");

    const preRecovery = await server.request("/recovery", {
      method: "POST",
      body: { username: "alex", recoveryProof: proof },
    });
    expect(preRecovery.status).toBe(404);

    const preReset = await server.request("/reset", {
      method: "POST",
      body: { username: "alex", recoveryProof: proof, proof, wrappedKeys: encodeBase64(randomBytes(64)) },
    });
    expect(preReset.status).toBe(404);

    const code = await server.setupCode();
    expect(code).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    expect(await server.setupCode()).toBe(code);

    const wrong = await server.request("/setup/check", { method: "POST", body: { setupCode: "AAAA-AAAA" } });
    expect(wrong.status).toBe(403);
    expect(parseRefusal(await wrong.json())?.error).toBe("wrong-setup-code");

    // Case, dashes, and spaces are ignored (S5).
    const messy = ` ${code?.toLowerCase().replace("-", "  ")} `;
    const right = await server.request("/setup/check", { method: "POST", body: { setupCode: messy } });
    expect(right.status).toBe(204);

    // Blank server name, invalid username (U1), and invalid key lengths (E4, E7) are refused.
    const blankName = await server.request("/setup", {
      method: "POST",
      body: { setupCode: messy, serverName: "   ", ...makeNewUserBody("alex", " Alex ") },
    });
    expect(blankName.status).toBe(400);

    const badUser = await server.request("/setup", {
      method: "POST",
      body: { setupCode: messy, serverName: "The House", ...makeNewUserBody("Bad_User") },
    });
    expect(badUser.status).toBe(400);

    const badSalt = await server.request("/setup", {
      method: "POST",
      body: {
        setupCode: messy,
        serverName: "The House",
        ...makeNewUserBody("alex"),
        salt: encodeBase64(randomBytes(8)),
      },
    });
    expect(badSalt.status).toBe(400);

    const badSigningKey = await server.request("/setup", {
      method: "POST",
      body: {
        setupCode: messy,
        serverName: "The House",
        ...makeNewUserBody("alex"),
        signingKey: encodeBase64(randomBytes(16)),
      },
    });
    expect(badSigningKey.status).toBe(400);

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

  test("only one of two concurrent setup requests from distinct networks consumes the Setup code (S6)", async ({
    server,
  }) => {
    const code = (await server.setupCode()) ?? "";
    const [first, second] = await server.atOnce("server", [
      () =>
        server.request("/setup", {
          method: "POST",
          remoteAddress: "198.51.100.1",
          body: { setupCode: code, serverName: "One", ...makeNewUserBody("alex") },
        }),
      () =>
        server.request("/setup", {
          method: "POST",
          remoteAddress: "198.51.100.2",
          body: { setupCode: code, serverName: "Two", ...makeNewUserBody("sam") },
        }),
    ]);

    const statuses = [first?.status, second?.status].sort();
    expect(statuses).toEqual([200, 403]);
  });

  test("rate-limits setup guesses per client network honoring trusted proxies (U23)", async ({ sql, connect }) => {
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

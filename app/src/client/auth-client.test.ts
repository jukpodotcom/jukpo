import { PROTOCOL_HEADER, PROTOCOL_VERSION } from "@jukpo/core";
import { describe, expect, it } from "vitest";
import { createAuthClient } from "./auth-client";
import type { HttpClient, SecretStore } from "./ports";
import { newRecoveryWords } from "../recovery-words";
import { createSessionVault } from "./sessions";

function memorySecrets(): SecretStore {
  let value: string | undefined;
  return {
    async read() {
      return value;
    },
    async write(next) {
      value = next;
    },
  };
}

function jsonResponse(body: unknown, status = 200, withProtocol = true): Response {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (withProtocol) headers[PROTOCOL_HEADER] = String(PROTOCOL_VERSION);
  return new Response(JSON.stringify(body), { status, headers });
}

describe("createAuthClient", () => {
  it("rejects insecure remote http origins before calling fetch (S3)", async () => {
    let called = false;
    const fetch: HttpClient = async () => {
      called = true;
      return jsonResponse({ state: "new" });
    };
    const client = createAuthClient({ secrets: memorySecrets(), fetch });
    await expect(client.servers.lookUp("http://notes.example.com")).rejects.toThrow(/https:\/\//);
    expect(called).toBe(false);
  });

  it("blocks path-segment traversal, invalid recovery word counts, and missing local sessions before calling fetch", async () => {
    let calls = 0;
    const fetch: HttpClient = async () => {
      calls++;
      return jsonResponse({ state: "new" });
    };
    const origin = "https://notes.example.com";
    const client = createAuthClient({ secrets: memorySecrets(), fetch });

    expect(await client.servers.logIn(origin, "..", "pw")).toEqual({ kind: "unknown-user" });
    expect(await client.servers.reset(origin, "ada", "only three words", "pw")).toEqual({ kind: "wrong-key" });
    expect(await client.servers.lookUpInvite(origin, "..")).toEqual({ kind: "unknown-invite" });
    expect(await client.servers.availability(origin, "..", "ada")).toEqual({ kind: "unknown-invite" });
    await expect(client.servers.availability(origin, "validToken", "..")).rejects.toThrow(/didn't say/i);
    await expect(client.accounts.unlock(origin, "ada", "pw")).rejects.toThrow(/logged this device out/i);
    await expect(client.accounts.createInvite(origin, "ada")).rejects.toThrow(/logged this device out/i);
    await expect(client.accounts.replaceRecoveryKey(origin, "ada", "pw", ["only", "two"])).rejects.toThrow(/12 words/i);
    await expect(client.accounts.revokeInvite(origin, "ada", "..")).rejects.toThrow(/no longer exists/i);
    expect(calls).toBe(0);
  });

  it("sends protocol header, redirect:error, and maps protocol, network, and malformed errors", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetch: HttpClient = async (url, init) => {
      seen.push({ url, init });
      if (url.endsWith("/server")) return jsonResponse({ state: "ready", name: "Studio" });
      return jsonResponse({ error: "bad-request", message: "bad" }, 400);
    };
    const client = createAuthClient({ secrets: memorySecrets(), fetch });
    expect(await client.servers.lookUp("https://notes.example.com")).toEqual({ kind: "ready", name: "Studio" });
    expect(seen[0]?.init.redirect).toBe("error");

    const noHeader = createAuthClient({
      secrets: memorySecrets(),
      fetch: async () => jsonResponse({ state: "new" }, 200, false),
    });
    await expect(noHeader.servers.lookUp("https://notes.example.com")).rejects.toThrow(/no jukpo server/i);

    const appTooOld = createAuthClient({
      secrets: memorySecrets(),
      fetch: async () => jsonResponse({ error: "app-too-old", message: "update" }, 426),
    });
    await expect(appTooOld.servers.lookUp("https://notes.example.com")).rejects.toThrow(/newer version of jukpo/i);

    const serverTooOld = createAuthClient({
      secrets: memorySecrets(),
      fetch: async () => jsonResponse({ error: "server-too-old", message: "old" }, 426),
    });
    await expect(serverTooOld.servers.lookUp("https://notes.example.com")).rejects.toThrow(/older version of jukpo/i);

    const malformed = createAuthClient({
      secrets: memorySecrets(),
      fetch: async () => jsonResponse({ state: "unexpected" }, 200),
    });
    await expect(malformed.servers.lookUp("https://notes.example.com")).rejects.toThrow(/doesn't understand/i);

    const offline = createAuthClient({
      secrets: memorySecrets(),
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(offline.servers.lookUp("https://notes.example.com")).rejects.toThrow(/couldn't reach/i);
  });

  it("maps too-many-tries, availability refusals, and signed-in refusals", async () => {
    const origin = "https://notes.example.com";
    const rateLimited = createAuthClient({
      secrets: memorySecrets(),
      fetch: async () => jsonResponse({ error: "too-many-tries", message: "slow down", retryAfter: 42 }, 429),
    });
    expect(await rateLimited.servers.checkSetupCode(origin, "wrong")).toEqual({
      kind: "too-many-tries",
      seconds: 42,
    });
    expect(await rateLimited.servers.availability(origin, "tok1", "ada")).toEqual({
      kind: "too-many-tries",
      seconds: 42,
    });

    const closed = createAuthClient({
      secrets: memorySecrets(),
      fetch: async () => jsonResponse({ error: "closed-invite", message: "closed" }, 410),
    });
    expect(await closed.servers.availability(origin, "tok1", "ada")).toEqual({ kind: "closed-invite" });

    const held = createAuthClient({
      secrets: memorySecrets(),
      fetch: async () => jsonResponse({ state: "held", until: "2026-12-20T00:00:00Z" }, 200),
    });
    expect(await held.servers.availability(origin, "tok1", "ada")).toEqual({
      kind: "held",
      until: Date.parse("2026-12-20T00:00:00Z"),
    });

    const badDate = createAuthClient({
      secrets: memorySecrets(),
      fetch: async () => jsonResponse({ state: "held", until: "not-a-date" }, 200),
    });
    await expect(badDate.servers.availability(origin, "tok1", "ada")).rejects.toThrow(/didn't say/i);

    const seeded = () => {
      const store = memorySecrets();
      void store.write(
        JSON.stringify({
          version: 1,
          sessions: {
            [`ada ${origin}`]: {
              origin,
              serverName: "Studio",
              username: "ada",
              displayName: "Ada",
              role: "user",
              token: "tok-ada",
              userId: "u-1",
              keys: "AAAA",
              salt: "BBBB",
              wrappedKeys: "CCCC",
            },
          },
        }),
      );
      return store;
    };

    const notAdmin = createAuthClient({
      secrets: seeded(),
      fetch: async () => jsonResponse({ error: "not-admin", message: "no" }, 403),
    });
    await expect(notAdmin.accounts.createInvite(origin, "ada")).rejects.toThrow(/only an admin/i);
    await expect(notAdmin.accounts.revokeInvite(origin, "ada", "tok1")).rejects.toThrow(/only an admin/i);

    const disabled = createAuthClient({
      secrets: seeded(),
      fetch: async () => jsonResponse({ error: "disabled", message: "disabled" }, 403),
    });
    await expect(disabled.accounts.createInvite(origin, "ada")).rejects.toThrow(/disabled this account/i);

    const deleted = createAuthClient({
      secrets: seeded(),
      fetch: async () => jsonResponse({ error: "deleted", message: "deleted" }, 403),
    });
    await expect(deleted.accounts.createInvite(origin, "ada")).rejects.toThrow(/removed this account/i);
  });

  it("persists sessions across restarts, revokes replaced tokens, and clears local session on offline logout", async () => {
    const secrets = memorySecrets();
    const origin = "https://notes.example.com";
    let online = true;
    let nextToken = 1;
    const loggedOutHeaders: string[] = [];

    const fetch: HttpClient = async (url, init) => {
      if (!online) throw new Error("network down");
      const { pathname } = new URL(url);
      if (pathname === "/setup") {
        return jsonResponse({
          token: `tok-${nextToken++}`,
          userId: "user-1",
          serverName: "Home",
          displayName: "Ada",
          role: "admin",
        });
      }
      if (pathname === "/logout") {
        const auth = new Headers(init.headers).get("authorization");
        if (auth !== null) loggedOutHeaders.push(auth);
        return new Response(null, { status: 204, headers: { [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) } });
      }
      return jsonResponse({ error: "bad-request", message: "unexpected" }, 400);
    };

    const first = createAuthClient({ secrets, fetch });
    const admin = {
      username: "ada",
      displayName: "Ada",
      password: "my-secret-password",
      recoveryKey: newRecoveryWords(),
    };
    const setup = await first.servers.setUp(origin, { setupCode: "CODE", serverName: "Home", admin });
    expect(setup).toEqual({
      kind: "ok",
      account: { serverAddress: origin, serverName: "Home", username: "ada", displayName: "Ada", role: "admin" },
    });

    // Re-signing in replaces the previous token and revokes the old one on the server.
    await first.servers.setUp(origin, { setupCode: "CODE", serverName: "Home", admin });
    expect(loggedOutHeaders).toEqual(["Bearer tok-1"]);

    // Reload a fresh client instance using the same SecretStore.
    const reloaded = createAuthClient({ secrets, fetch });
    const vault = createSessionVault(secrets);
    expect(await reloaded.accounts.list()).toEqual([
      { serverAddress: origin, serverName: "Home", username: "ada", displayName: "Ada", role: "admin" },
    ]);
    expect(await vault.isPassword(origin, "ada", "my-secret-password")).toBe(true);
    expect(await vault.isPassword(origin, "ada", "wrong-password")).toBe(false);
    const session = await vault.session(origin, "ada");
    expect(session?.token).toBe("tok-2");
    expect(session?.userId).toBe("user-1");

    // Offline logout still removes the local session without throwing.
    online = false;
    expect(await reloaded.accounts.logOut(origin, "ada")).toEqual([]);
    expect(await vault.session(origin, "ada")).toBeUndefined();
  });
});

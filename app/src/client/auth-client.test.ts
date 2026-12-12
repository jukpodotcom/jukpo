import { PROTOCOL_HEADER, PROTOCOL_VERSION } from "@jukpo/core";
import { describe, expect, it } from "vitest";
import { createAuthClient } from "./auth-client";
import type { HttpClient, SecretStore } from "./ports";
import { newRecoveryWords } from "./recovery-words";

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

  it("sends protocol header, redirect:error, and maps protocol and network errors", async () => {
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

    const offline = createAuthClient({
      secrets: memorySecrets(),
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(offline.servers.lookUp("https://notes.example.com")).rejects.toThrow(/couldn't reach/i);
  });

  it("maps too-many-tries refusals with retryAfter seconds", async () => {
    const client = createAuthClient({
      secrets: memorySecrets(),
      fetch: async () => jsonResponse({ error: "too-many-tries", message: "slow down", retryAfter: 42 }, 429),
    });
    expect(await client.servers.checkSetupCode("https://notes.example.com", "wrong")).toEqual({
      kind: "too-many-tries",
      seconds: 42,
    });
  });

  it("persists sessions across client restarts and clears local session on offline logout", async () => {
    const secrets = memorySecrets();
    const origin = "https://notes.example.com";
    let online = true;
    let logoutToken: string | undefined;

    const fetch: HttpClient = async (url, init) => {
      if (!online) throw new Error("network down");
      const { pathname } = new URL(url);
      if (pathname === "/setup") {
        return jsonResponse({
          token: "tok-1",
          userId: "user-1",
          serverName: "Home",
          displayName: "Ada",
          role: "admin",
        });
      }
      if (pathname === "/logout") {
        const headers = new Headers(init.headers);
        logoutToken = headers.get("authorization") ?? undefined;
        return new Response(null, { status: 204, headers: { [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) } });
      }
      return jsonResponse({ error: "bad-request", message: "unexpected" }, 400);
    };

    const first = createAuthClient({ secrets, fetch });
    const setup = await first.servers.setUp(origin, {
      setupCode: "CODE",
      serverName: "Home",
      admin: {
        username: "ada",
        displayName: "Ada",
        password: "my-secret-password",
        recoveryKey: newRecoveryWords(),
      },
    });
    expect(setup).toEqual({
      kind: "ok",
      account: { serverAddress: origin, serverName: "Home", username: "ada", displayName: "Ada", role: "admin" },
    });

    // Reload a fresh client instance using the same SecretStore.
    const reloaded = createAuthClient({ secrets, fetch });
    expect(await reloaded.accounts.list()).toEqual([
      { serverAddress: origin, serverName: "Home", username: "ada", displayName: "Ada", role: "admin" },
    ]);
    expect(await reloaded.isPassword(origin, "ada", "my-secret-password")).toBe(true);
    expect(await reloaded.isPassword(origin, "ada", "wrong-password")).toBe(false);
    const session = await reloaded.session(origin, "ada");
    expect(session?.token).toBe("tok-1");
    expect(session?.userId).toBe("user-1");

    // Offline logout still removes the local session without throwing.
    online = false;
    expect(await reloaded.accounts.logOut(origin, "ada")).toEqual([]);
    expect(await reloaded.session(origin, "ada")).toBeUndefined();
    expect(logoutToken).toBeUndefined();
  });
});

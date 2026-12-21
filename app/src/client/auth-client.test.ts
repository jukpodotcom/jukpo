import { encodeBase64, PROTOCOL_HEADER, PROTOCOL_VERSION } from "@jukpo/core";
import { describe, expect, it } from "vitest";
import { createAuthClient } from "./auth-client";
import type { HttpClient, SecretStore } from "./ports";
import { newRecoveryWords } from "../recovery-words";
import { createServerMetadata } from "./server-metadata";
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

  it("blocks path traversal, bad recovery word counts, and missing local sessions before calling fetch", async () => {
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

  it("keeps sessions across restarts, revokes replaced tokens, clears local session on offline logout", async () => {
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

describe("Server admin calls", () => {
  const origin = "https://notes.example.com";
  const until = "2026-12-23T00:00:00.000Z";
  const keys = {
    signingKey: encodeBase64(new Uint8Array(32).fill(1)),
    encryptionKey: encodeBase64(new Uint8Array(32)),
  };
  const person = (id: string, username: string, displayName: string, role: "admin" | "user", disabled = false) => ({
    id,
    username,
    displayName,
    role,
    disabled,
    ...keys,
  });
  const people = (serverName: string, adaRole: "admin" | "user" = "admin") => ({
    state: "user",
    serverName,
    users: [
      person("11111111-1111-4111-8111-111111111111", "ada", "Ada L.", adaRole),
      person("22222222-2222-4222-8222-222222222222", "sam", "Sam", "user", true),
    ],
    deleted: [{ username: "kim", displayName: "Kim", until }],
    invites: [{ token: "inv-1", expiresAt: until, createdBy: { username: "ada", displayName: "Ada L." } }],
  });
  const directory = (serverName: string, adaRole: "admin" | "user" = "admin") => ({
    kind: "user",
    serverName,
    users: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        username: "ada",
        displayName: "Ada L.",
        role: adaRole,
        disabled: false,
      },
      { id: "22222222-2222-4222-8222-222222222222", username: "sam", displayName: "Sam", role: "user", disabled: true },
    ],
    deleted: [{ username: "kim", displayName: "Kim", heldUntil: Date.parse(until) }],
    invites: [{ token: "inv-1", expiresAt: Date.parse(until), createdBy: { username: "ada", displayName: "Ada L." } }],
  });

  async function signedIn(fetch: HttpClient) {
    const secrets = memorySecrets();
    const vault = createSessionVault(secrets);
    await vault.keep({
      origin,
      serverName: "Studio",
      username: "ada",
      displayName: "Ada",
      role: "admin",
      token: "tok-ada",
      userId: "11111111-1111-4111-8111-111111111111",
      keys: "AAAA",
      salt: "BBBB",
      wrappedKeys: "CCCC",
    });
    let changes = 0;
    const metadata = createServerMetadata({ vault, onChanged: () => changes++ });
    const client = createAuthClient({ secrets, fetch, vault, metadata });
    return { client, vault, changes: () => changes };
  }

  function recording(answer: (path: string) => Response) {
    const calls: { method: string; path: string; body: unknown; auth: string | null }[] = [];
    const fetch: HttpClient = async (url, init) => {
      const { pathname } = new URL(url);
      const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({
        method: init.method ?? "GET",
        path: pathname,
        body,
        auth: new Headers(init.headers).get("authorization"),
      });
      return answer(pathname);
    };
    return { fetch, calls };
  }

  it("reads the directory and saves the Account's latest Server name, Display name, and role", async () => {
    const { fetch, calls } = recording(() => jsonResponse(people("Workshop")));
    const { client, vault, changes } = await signedIn(fetch);

    expect(await client.accounts.serverDirectory(origin, "ada")).toEqual(directory("Workshop"));
    expect(calls).toEqual([{ method: "GET", path: "/people", body: undefined, auth: "Bearer tok-ada" }]);
    expect(await vault.list()).toEqual([
      { serverAddress: origin, serverName: "Workshop", username: "ada", displayName: "Ada L.", role: "admin" },
    ]);
    expect(changes()).toBe(1);

    await client.accounts.serverDirectory(origin, "ada");
    expect(changes()).toBe(1);
  });

  it("answers a deleted Account with its undo deadline and leaves its metadata alone (A10)", async () => {
    const { fetch } = recording(() => jsonResponse({ state: "deleted", until }));
    const { client, changes } = await signedIn(fetch);
    expect(await client.accounts.serverDirectory(origin, "ada")).toEqual({
      kind: "deleted",
      heldUntil: Date.parse(until),
    });
    expect(changes()).toBe(0);
  });

  it("refuses answers it cannot read, such as an unparseable date", async () => {
    const badDate = { ...people("Studio"), deleted: [{ username: "kim", displayName: "Kim", until: "soon" }] };
    const { fetch } = recording(() => jsonResponse(badDate));
    const { client } = await signedIn(fetch);
    await expect(client.accounts.serverDirectory(origin, "ada")).rejects.toThrow(/doesn't understand/i);
  });

  it("renames the Server, refusing a blank name before and after asking (A1, S8)", async () => {
    let answer = jsonResponse(people("Atelier"));
    const { fetch, calls } = recording(() => answer);
    const { client, vault } = await signedIn(fetch);

    expect(await client.accounts.renameServer(origin, "ada", "Atelier")).toEqual(directory("Atelier"));
    expect(calls).toEqual([
      { method: "POST", path: "/server/name", body: { name: "Atelier" }, auth: "Bearer tok-ada" },
    ]);
    expect((await vault.list())[0]?.serverName).toBe("Atelier");

    await expect(client.accounts.renameServer(origin, "ada", "   ")).rejects.toThrow("The server name can't be blank.");
    expect(calls).toHaveLength(1);
    answer = jsonResponse({ error: "bad-request", message: "no" }, 400);
    await expect(client.accounts.renameServer(origin, "ada", " ")).rejects.toThrow(/can't be blank/);
  });

  it.each(["make-admin", "remove-admin", "disable", "enable", "delete", "restore"] as const)(
    "sends %s for another User and answers with the directory (A1)",
    async (change) => {
      const { fetch, calls } = recording(() => jsonResponse(people("Studio")));
      const { client } = await signedIn(fetch);
      expect(await client.accounts.changeUser(origin, "ada", "sam", change)).toEqual(directory("Studio"));
      expect(calls).toEqual([
        { method: "POST", path: `/users/sam/${change}`, body: undefined, auth: "Bearer tok-ada" },
      ]);
    },
  );

  it("explains each refusal of an Admin change (A1, A3, A11)", async () => {
    let refusal = "own-user";
    const { fetch, calls } = recording(() => jsonResponse({ error: refusal, message: "no" }, 403));
    const { client } = await signedIn(fetch);
    const change = (change: "disable" | "restore") => client.accounts.changeUser(origin, "ada", "sam", change);

    await expect(change("disable")).rejects.toThrow("Ask another admin to change your own account.");
    refusal = "not-admin";
    await expect(change("disable")).rejects.toThrow("You're no longer an admin on notes.example.com.");
    await expect(client.accounts.renameServer(origin, "ada", "Mine")).rejects.toThrow(/no longer an admin/);
    refusal = "unknown-user";
    await expect(change("disable")).rejects.toThrow("notes.example.com no longer has @sam.");
    await expect(change("restore")).rejects.toThrow("The 7 days to undo deleting @sam have passed.");
    refusal = "disabled";
    await expect(change("disable")).rejects.toThrow(/disabled this account/);
    await expect(client.accounts.serverDirectory(origin, "ada")).resolves.toEqual({
      kind: "refused",
      reason: "disabled",
    });
    refusal = "deleted";
    await expect(client.accounts.serverDirectory(origin, "ada")).resolves.toEqual({
      kind: "refused",
      reason: "deleted",
    });
    refusal = "logged-out";
    await expect(client.accounts.serverDirectory(origin, "ada")).resolves.toEqual({
      kind: "refused",
      reason: "logged-out",
    });
    await expect(change("disable")).rejects.toThrow(/logged this device out/);

    const sent = calls.length;
    await expect(client.accounts.changeUser(origin, "ada", "Not A User", "disable")).rejects.toThrow(/no longer has/);
    expect(calls).toHaveLength(sent);
  });

  it("learns the acting Account lost its Admin role from any directory answer", async () => {
    const { fetch } = recording(() => jsonResponse(people("Studio", "user")));
    const { client, vault } = await signedIn(fetch);
    await client.accounts.serverDirectory(origin, "ada");
    expect((await vault.list())[0]?.role).toBe("user");
  });

  it("updates a co-signed-in Account's role in the vault when another local Admin changes it", async () => {
    const { fetch } = recording(() => jsonResponse(people("Studio")));
    const { client, vault, changes } = await signedIn(fetch);
    await vault.keep({
      origin,
      serverName: "Studio",
      username: "sam",
      displayName: "Sam",
      role: "admin",
      token: "tok-sam",
      userId: "22222222-2222-4222-8222-222222222222",
      keys: "AAAA",
      salt: "BBBB",
      wrappedKeys: "CCCC",
    });

    await client.accounts.changeUser(origin, "ada", "sam", "remove-admin");
    expect((await vault.list()).find((account) => account.username === "sam")?.role).toBe("user");
    expect(changes()).toBe(1);
  });

  it("drops a stale GET /people response that arrives after renameServer succeeds", async () => {
    const secrets = memorySecrets();
    const vault = createSessionVault(secrets);
    await vault.keep({
      origin,
      serverName: "Workshop",
      username: "ada",
      displayName: "Ada",
      role: "admin",
      token: "tok-ada",
      userId: "11111111-1111-4111-8111-111111111111",
      keys: "AAAA",
      salt: "BBBB",
      wrappedKeys: "CCCC",
    });
    let releaseRead: (() => void) | undefined;
    const readStarted = new Promise<void>((resolve) => {
      const prev = resolve;
      releaseRead = prev;
    });
    let markReadStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      markReadStarted = resolve;
    });
    const fetch: HttpClient = async (url) => {
      const { pathname } = new URL(url);
      if (pathname === "/people") {
        markReadStarted?.();
        await readStarted;
        return jsonResponse(people("Workshop"));
      }
      if (pathname === "/server/name") return jsonResponse(people("Atelier"));
      return jsonResponse({ error: "bad-request", message: "no" }, 400);
    };

    const client = createAuthClient({ secrets, fetch, vault });
    const staleRead = client.accounts.serverDirectory(origin, "ada");
    await started;
    await client.accounts.renameServer(origin, "ada", "Atelier");
    releaseRead?.();
    await staleRead;
    expect((await vault.list())[0]?.serverName).toBe("Atelier");
  });

  it("does not let a delayed renameServer answer revert a newer demotion learned from serverDirectory", async () => {
    const secrets = memorySecrets();
    const vault = createSessionVault(secrets);
    await vault.keep({
      origin,
      serverName: "Workshop",
      username: "ada",
      displayName: "Ada",
      role: "admin",
      token: "tok-ada",
      userId: "11111111-1111-4111-8111-111111111111",
      keys: "AAAA",
      salt: "BBBB",
      wrappedKeys: "CCCC",
    });
    let releaseRename: (() => void) | undefined;
    let markRenameStarted: (() => void) | undefined;
    const renameStarted = new Promise<void>((resolve) => {
      markRenameStarted = resolve;
    });
    const fetch: HttpClient = async (url) => {
      const { pathname } = new URL(url);
      if (pathname === "/server/name") {
        markRenameStarted?.();
        await new Promise<void>((resolve) => {
          releaseRename = resolve;
        });
        return jsonResponse(people("Atelier", "admin"));
      }
      if (pathname === "/people") return jsonResponse(people("Atelier", "user"));
      return jsonResponse({ error: "bad-request", message: "no" }, 400);
    };

    const client = createAuthClient({ secrets, fetch, vault });
    const delayedRename = client.accounts.renameServer(origin, "ada", "Atelier");
    await renameStarted;
    await client.accounts.serverDirectory(origin, "ada");
    expect((await vault.list())[0]).toMatchObject({ serverName: "Atelier", role: "user" });
    releaseRename?.();
    await delayedRename;
    expect((await vault.list())[0]).toMatchObject({ serverName: "Atelier", role: "user" });
  });

  it("updates display name via /me/display-name and syncs local Account metadata", async () => {
    const { fetch, calls } = recording((pathname) => {
      if (pathname === "/me/display-name") {
        return jsonResponse({
          state: "user",
          serverName: "Studio",
          users: [person("11111111-1111-4111-8111-111111111111", "ada", "Ada Byron", "admin")],
          deleted: [],
          invites: [],
        });
      }
      return jsonResponse({ error: "bad-request", message: "unexpected" }, 400);
    });
    const { client, vault, changes } = await signedIn(fetch);

    const updated = await client.accounts.changeDisplayName(origin, "ada", "Ada Byron");
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/me/display-name",
        body: { displayName: "Ada Byron" },
        auth: "Bearer tok-ada",
      },
    ]);
    expect(updated.kind).toBe("user");
    expect(await vault.list()).toEqual([
      { serverAddress: origin, serverName: "Studio", username: "ada", displayName: "Ada Byron", role: "admin" },
    ]);
    expect(changes()).toBe(1);
  });

  it("does not let a delayed changeDisplayName revert a newer demotion from serverDirectory", async () => {
    const secrets = memorySecrets();
    const vault = createSessionVault(secrets);
    await vault.keep({
      origin,
      serverName: "Workshop",
      username: "ada",
      displayName: "Ada",
      role: "admin",
      token: "tok-ada",
      userId: "11111111-1111-4111-8111-111111111111",
      keys: "AAAA",
      salt: "BBBB",
      wrappedKeys: "CCCC",
    });
    let releaseDisplay: (() => void) | undefined;
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const fetch: HttpClient = async (url) => {
      const { pathname } = new URL(url);
      if (pathname === "/me/display-name") {
        markStarted?.();
        await new Promise<void>((resolve) => {
          releaseDisplay = resolve;
        });
        return jsonResponse({
          state: "user",
          serverName: "Workshop",
          users: [person("11111111-1111-4111-8111-111111111111", "ada", "Ada Byron", "admin")],
          deleted: [],
          invites: [],
        });
      }
      if (pathname === "/people") return jsonResponse(people("Workshop", "user"));
      return jsonResponse({ error: "bad-request", message: "no" }, 400);
    };

    const client = createAuthClient({ secrets, fetch, vault });
    const delayedDisplay = client.accounts.changeDisplayName(origin, "ada", "Ada Byron");
    await started;
    await client.accounts.serverDirectory(origin, "ada");
    expect((await vault.list())[0]).toMatchObject({ role: "user" });
    releaseDisplay?.();
    await delayedDisplay;
    expect((await vault.list())[0]).toMatchObject({ displayName: "Ada Byron", role: "user" });
  });

  it("serializes concurrent password change and recovery rotation to preserve the offline password", async () => {
    const secrets = memorySecrets();
    const vault = createSessionVault(secrets);
    let storedSalt = "";
    let storedProof = "";
    let storedWrapped = "";
    let unlockCalls = 0;
    let releaseFirstUnlock: (() => void) | undefined;
    let markFirstUnlock: (() => void) | undefined;
    const firstUnlockStarted = new Promise<void>((resolve) => {
      markFirstUnlock = resolve;
    });

    const fetch: HttpClient = async (url, init) => {
      const { pathname } = new URL(url);
      const raw: unknown = typeof init.body === "string" ? JSON.parse(init.body) : {};
      const field = (key: string): string =>
        typeof raw === "object" && raw !== null && key in raw ? String(Reflect.get(raw, key)) : "";
      if (pathname === "/setup") {
        storedSalt = field("salt");
        storedProof = field("proof");
        storedWrapped = field("wrappedKeys");
        return jsonResponse({
          token: "tok-1",
          userId: "11111111-1111-4111-8111-111111111111",
          serverName: "Studio",
          displayName: "Ada",
          role: "admin",
        });
      }
      if (pathname === "/users/ada/salt") return jsonResponse({ salt: storedSalt });
      if (pathname === "/me/unlock") {
        unlockCalls++;
        if (unlockCalls === 1) {
          markFirstUnlock?.();
          await new Promise<void>((resolve) => {
            releaseFirstUnlock = resolve;
          });
        }
        if (field("proof") !== storedProof) {
          return jsonResponse({ error: "wrong-password", message: "wrong password" }, 401);
        }
        return jsonResponse({ wrappedKeys: storedWrapped });
      }
      if (pathname === "/me/password") {
        if (field("proof") !== storedProof) {
          return jsonResponse({ error: "wrong-password", message: "wrong password" }, 401);
        }
        storedProof = field("newProof");
        storedWrapped = field("wrappedKeys");
        return new Response(null, { status: 204, headers: { [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) } });
      }
      if (pathname === "/me/recovery-key") {
        if (field("proof") !== storedProof) {
          return jsonResponse({ error: "wrong-password", message: "wrong password" }, 401);
        }
        return new Response(null, { status: 204, headers: { [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) } });
      }
      return jsonResponse({ error: "bad-request", message: "unexpected" }, 400);
    };

    const client = createAuthClient({ secrets, fetch, vault });
    await client.servers.setUp(origin, {
      setupCode: "CODE",
      serverName: "Studio",
      admin: { username: "ada", displayName: "Ada", password: "old-password-123", recoveryKey: newRecoveryWords() },
    });

    const passwordChange = client.accounts.changePassword(origin, "ada", "old-password-123", "new-password-456");
    await firstUnlockStarted;
    const recoveryRotation = client.accounts.replaceRecoveryKey(origin, "ada", "old-password-123", newRecoveryWords());
    releaseFirstUnlock?.();

    expect(await passwordChange).toEqual({ kind: "ok" });
    expect(await recoveryRotation).toEqual({ kind: "wrong-password" });
    expect(await vault.isPassword(origin, "ada", "new-password-456")).toBe(true);
    expect(await vault.isPassword(origin, "ada", "old-password-123")).toBe(false);
  });
});

import { encodeBase64 } from "@jukpo/core";
import { describe, expect } from "vitest";
import { createAuthClient } from "../app/src/client/auth-client";
import type { HttpClient, SecretStore } from "../app/src/client/ports";
import { newRecoveryWords } from "../app/src/client/recovery-words";
import { test, type TestServer } from "../server/src/test-app";

function memorySecrets(): SecretStore {
  let stored: string | undefined;
  return {
    async read() {
      return stored;
    },
    async write(next) {
      stored = next;
    },
  };
}

function fetchToServer(server: TestServer): HttpClient {
  return (url, init) => {
    const parsed = new URL(url);
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    return server.request(`${parsed.pathname}${parsed.search}`, {
      method: init.method ?? "GET",
      headers,
      body,
      protocol: null,
    });
  };
}

describe("auth-client against real server", () => {
  test(
    "runs setup, invite lifecycle, join, login, password change, recovery reset, and logout",
    { timeout: 15_000 },
    async ({ server }) => {
      const origin = "https://notes.example.com";
      const secrets = memorySecrets();
      const client = createAuthClient({ secrets, fetch: fetchToServer(server) });

      // 1. New server lookup and setup code check.
      expect(await client.servers.lookUp(origin)).toEqual({ kind: "new" });
      const setupCode = (await server.setupCode()) ?? "";
      expect(await client.servers.checkSetupCode(origin, "wrong-code")).toEqual({ kind: "wrong-setup-code" });
      expect(await client.servers.checkSetupCode(origin, setupCode)).toEqual({ kind: "ok" });

      // 2. Complete server setup as admin.
      const adminRecovery = newRecoveryWords();
      const setup = await client.servers.setUp(origin, {
        setupCode,
        serverName: "Workshop",
        admin: {
          username: "ada",
          displayName: "Ada",
          password: "initial-password-123",
          recoveryKey: adminRecovery,
        },
      });
      expect(setup).toEqual({
        kind: "ok",
        account: {
          serverAddress: origin,
          serverName: "Workshop",
          username: "ada",
          displayName: "Ada",
          role: "admin",
        },
      });
      expect(await client.servers.lookUp(origin)).toEqual({ kind: "ready", name: "Workshop" });

      const initialKeys = (await client.session(origin, "ada"))?.keys;
      expect(initialKeys).toBeDefined();

      // 3. Create invite, look it up, check username availability, and join as a second user.
      const invite = await client.accounts.createInvite(origin, "ada");
      expect(invite.token.length).toBeGreaterThan(10);
      expect(invite.expiresAt).toBeGreaterThan(Date.now());

      expect(await client.servers.lookUpInvite(origin, invite.token)).toEqual({
        kind: "open",
        serverName: "Workshop",
        invitedBy: { username: "ada", displayName: "Ada" },
      });
      expect(await client.servers.availability(origin, invite.token, "ada")).toEqual({ kind: "taken" });
      expect(await client.servers.availability(origin, invite.token, "sam")).toEqual({ kind: "free" });

      const samRecovery = newRecoveryWords();
      const joined = await client.servers.join(origin, invite.token, {
        username: "sam",
        displayName: "Sam",
        password: "sam-password-123",
        recoveryKey: samRecovery,
      });
      expect(joined).toEqual({
        kind: "ok",
        account: {
          serverAddress: origin,
          serverName: "Workshop",
          username: "sam",
          displayName: "Sam",
          role: "user",
        },
      });
      expect(await client.accounts.list()).toHaveLength(2);

      // 4. Create and revoke a second invite.
      const secondInvite = await client.accounts.createInvite(origin, "ada");
      await client.accounts.revokeInvite(origin, "ada", secondInvite.token);
      expect(await client.servers.lookUpInvite(origin, secondInvite.token)).toMatchObject({ kind: "revoked" });

      // 5. Unlock, change password, and rotate recovery key while preserving UserKeys.
      expect(await client.accounts.unlock(origin, "ada", "wrong")).toEqual({ kind: "wrong-password" });
      expect(await client.accounts.unlock(origin, "ada", "initial-password-123")).toEqual({ kind: "ok" });
      expect(
        await client.accounts.changePassword(origin, "ada", "initial-password-123", "updated-password-456"),
      ).toEqual({ kind: "ok" });
      expect(await client.isPassword(origin, "ada", "updated-password-456")).toBe(true);
      expect(await client.isPassword(origin, "ada", "initial-password-123")).toBe(false);

      const rotatedRecovery = newRecoveryWords();
      expect(await client.accounts.replaceRecoveryKey(origin, "ada", "updated-password-456", rotatedRecovery)).toEqual({
        kind: "ok",
      });

      // 6. Log out and log back in with the new password, then reset via the rotated recovery key.
      await client.accounts.logOut(origin, "ada");
      expect(await client.accounts.list()).toHaveLength(1);
      expect(await client.servers.logIn(origin, "ada", "initial-password-123")).toEqual({ kind: "wrong-password" });
      expect(await client.servers.logIn(origin, "ada", "updated-password-456")).toMatchObject({ kind: "ok" });

      const reset = await client.servers.reset(origin, "ada", rotatedRecovery.join(" "), "recovered-password-789");
      expect(reset).toMatchObject({ kind: "ok" });

      // Signing and encryption public keys remain identical after password change and recovery reset (U15).
      const recoveredKeys = (await client.session(origin, "ada"))?.keys;
      expect(recoveredKeys).toBeDefined();
      if (initialKeys && recoveredKeys) {
        expect(encodeBase64(recoveredKeys.signing.publicKey)).toBe(encodeBase64(initialKeys.signing.publicKey));
        expect(encodeBase64(recoveredKeys.encryption.publicKey)).toBe(encodeBase64(initialKeys.encryption.publicKey));
      }
    },
  );
});

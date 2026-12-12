import { randomBytes } from "node:crypto";
import {
  encodeBase64,
  parseLoginAnswer,
  parseRecoveryAnswer,
  parseRefusal,
  parseSaltAnswer,
  parseSessionAnswer,
  parseUnlockAnswer,
} from "@jukpo/core";
import { describe, expect } from "vitest";
import { makeNewUserBody, test, type TestServer } from "./test-app";

async function setupAdmin(server: TestServer, username = "alex", displayName = "Alex") {
  const code = (await server.setupCode()) ?? "";
  const user = makeNewUserBody(username, displayName);
  const res = await server.request("/setup", {
    method: "POST",
    body: { setupCode: code, serverName: "The House", ...user },
  });
  expect(res.status).toBe(200);
  const session = parseSessionAnswer(await res.json());
  if (!session) throw new Error("Expected setup session");
  return { user, session };
}

describe("accounts and sessions", () => {
  test("salt lookup returns salt for known user and rate-limits unknown lookups (E4, U23)", async ({ server }) => {
    const { user } = await setupAdmin(server);

    const found = await server.request(`/users/${user.username}/salt`);
    expect(found.status).toBe(200);
    expect(parseSaltAnswer(await found.json())).toEqual({ salt: user.salt });

    for (let i = 0; i < 20; i++) {
      const missing = await server.request("/users/nobody/salt", { remoteAddress: "203.0.113.7" });
      expect(missing.status).toBe(404);
      expect(parseRefusal(await missing.json())?.error).toBe("unknown-user");
    }

    const throttled = await server.request("/users/nobody/salt", { remoteAddress: "203.0.113.7" });
    expect(throttled.status).toBe(429);
    expect(parseRefusal(await throttled.json())?.retryAfter).toBe(2);
  });

  test("login, logout, unlock, password change, and recovery reset follow contract (U8 to U20)", async ({ server }) => {
    const { user, session: firstSession } = await setupAdmin(server);

    // Login succeeds and returns wrapped keys (U11, E5).
    const login = await server.request("/login", {
      method: "POST",
      body: { username: user.username, proof: user.proof },
    });
    expect(login.status).toBe(200);
    const loggedIn = parseLoginAnswer(await login.json());
    expect(loggedIn?.wrappedKeys).toBe(user.wrappedKeys);
    expect(loggedIn?.serverName).toBe("The House");

    // Unlock returns wrapped keys for signed-in user.
    const unlock = await server.request("/me/unlock", {
      method: "POST",
      token: loggedIn?.token,
      body: { proof: user.proof },
    });
    expect(unlock.status).toBe(200);
    expect(parseUnlockAnswer(await unlock.json())).toEqual({ wrappedKeys: user.wrappedKeys });

    // Changing password requires current proof and keeps all sessions logged in (U12).
    const newProof = encodeBase64(randomBytes(32));
    const newWrappedKeys = encodeBase64(randomBytes(105));
    const changed = await server.request("/me/password", {
      method: "POST",
      token: loggedIn?.token,
      body: { proof: user.proof, newProof, wrappedKeys: newWrappedKeys },
    });
    expect(changed.status).toBe(204);

    // First session still works with the new password.
    const stillSignedIn = await server.request("/me/unlock", {
      method: "POST",
      token: firstSession.token,
      body: { proof: newProof },
    });
    expect(stillSignedIn.status).toBe(200);
    expect(parseUnlockAnswer(await stillSignedIn.json())).toEqual({ wrappedKeys: newWrappedKeys });

    // Recovery returns recoveryWrappedKeys and reset replaces password while recovery key keeps working (U14, U15).
    const recovery = await server.request("/recovery", {
      method: "POST",
      body: { username: user.username, recoveryProof: user.recoveryProof },
    });
    expect(recovery.status).toBe(200);
    expect(parseRecoveryAnswer(await recovery.json())).toEqual({ recoveryWrappedKeys: user.recoveryWrappedKeys });

    const resetProof = encodeBase64(randomBytes(32));
    const resetWrapped = encodeBase64(randomBytes(105));
    const reset = await server.request("/reset", {
      method: "POST",
      body: {
        username: user.username,
        recoveryProof: user.recoveryProof,
        proof: resetProof,
        wrappedKeys: resetWrapped,
      },
    });
    expect(reset.status).toBe(200);
    const resetSession = parseSessionAnswer(await reset.json());
    expect(resetSession?.userId).toBe(firstSession.userId);

    // Old recovery key still works after reset (U14).
    const recoveryAgain = await server.request("/recovery", {
      method: "POST",
      body: { username: user.username, recoveryProof: user.recoveryProof },
    });
    expect(recoveryAgain.status).toBe(200);

    // Rotating recovery key replaces old recovery key immediately (U18).
    const nextRecoveryProof = encodeBase64(randomBytes(32));
    const nextRecoveryWrapped = encodeBase64(randomBytes(105));
    const rotated = await server.request("/me/recovery-key", {
      method: "POST",
      token: resetSession?.token,
      body: { proof: resetProof, recoveryProof: nextRecoveryProof, recoveryWrappedKeys: nextRecoveryWrapped },
    });
    expect(rotated.status).toBe(204);

    const oldRecovery = await server.request("/recovery", {
      method: "POST",
      body: { username: user.username, recoveryProof: user.recoveryProof },
    });
    expect(oldRecovery.status).toBe(401);
    expect(parseRefusal(await oldRecovery.json())?.error).toBe("wrong-key");

    // Logout ends only that session and is idempotent (U20).
    const loggedOut = await server.request("/logout", { method: "POST", token: resetSession?.token });
    expect(loggedOut.status).toBe(204);
    const loggedOutAgain = await server.request("/logout", { method: "POST", token: resetSession?.token });
    expect(loggedOutAgain.status).toBe(204);

    const afterLogout = await server.request("/me/unlock", {
      method: "POST",
      token: resetSession?.token,
      body: { proof: resetProof },
    });
    expect(afterLogout.status).toBe(401);
    expect(parseRefusal(await afterLogout.json())?.error).toBe("logged-out");
  });

  test("hides disabled state until valid credential is presented (U10, U17)", async ({ sql, server }) => {
    const { user } = await setupAdmin(server);
    await sql`update users set disabled = true where username = ${user.username}`;

    const wrongPw = await server.request("/login", {
      method: "POST",
      body: { username: user.username, proof: encodeBase64(randomBytes(32)) },
    });
    expect(wrongPw.status).toBe(401);
    expect(parseRefusal(await wrongPw.json())?.error).toBe("wrong-password");

    const rightPw = await server.request("/login", {
      method: "POST",
      body: { username: user.username, proof: user.proof },
    });
    expect(rightPw.status).toBe(403);
    expect(parseRefusal(await rightPw.json())?.error).toBe("disabled");

    const rightRecovery = await server.request("/recovery", {
      method: "POST",
      body: { username: user.username, recoveryProof: user.recoveryProof },
    });
    expect(rightRecovery.status).toBe(403);
    expect(parseRefusal(await rightRecovery.json())?.error).toBe("disabled");
  });

  test("enforces exponential backoff across concurrent wrong tries and clears on success (U22)", async ({ server }) => {
    const { user } = await setupAdmin(server);
    const wrong = encodeBase64(randomBytes(32));

    // 6 concurrent wrong tries: first 5 count, 6th gets 429 too-many-tries (2s wait).
    const responses = await server.atOnce(
      "users",
      Array.from(
        { length: 6 },
        () => () => server.request("/login", { method: "POST", body: { username: user.username, proof: wrong } }),
      ),
    );
    const statuses = responses.map((r) => r.status).sort();
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);

    // Waiting 2 seconds lets a valid credential succeed and clear the failed count.
    server.wait(2_000);
    const ok = await server.request("/login", {
      method: "POST",
      body: { username: user.username, proof: user.proof },
    });
    expect(ok.status).toBe(200);
  });
});

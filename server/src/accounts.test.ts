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
  test("salt lookup and unknown-user login/recovery probes share per-network rate limiting (E4, U8, U23)", async ({
    server,
  }) => {
    const { user } = await setupAdmin(server);
    const dummyProof = encodeBase64(randomBytes(32));

    const found = await server.request(`/users/${user.username}/salt`);
    expect(found.status).toBe(200);
    expect(parseSaltAnswer(await found.json())).toEqual({ salt: user.salt });

    // 10 unknown salt probes + 10 unknown login probes exhaust the 20-try network bucket.
    for (let i = 0; i < 10; i++) {
      const missing = await server.request("/users/nobody/salt", { remoteAddress: "203.0.113.7" });
      expect(missing.status).toBe(404);
      expect(parseRefusal(await missing.json())?.error).toBe("unknown-user");
    }
    for (let i = 0; i < 10; i++) {
      const missingLogin = await server.request("/login", {
        method: "POST",
        remoteAddress: "203.0.113.7",
        body: { username: "nobody", proof: dummyProof },
      });
      expect(missingLogin.status).toBe(404);
      expect(parseRefusal(await missingLogin.json())?.error).toBe("unknown-user");
    }

    // Once throttled, even a known username on /login gets 429 so no enumeration oracle leaks.
    const throttledSalt = await server.request("/users/nobody/salt", { remoteAddress: "203.0.113.7" });
    expect(throttledSalt.status).toBe(429);
    expect(parseRefusal(await throttledSalt.json())?.retryAfter).toBe(2);

    const throttledLogin = await server.request("/login", {
      method: "POST",
      remoteAddress: "203.0.113.7",
      body: { username: user.username, proof: user.proof },
    });
    expect(throttledLogin.status).toBe(429);
    expect(parseRefusal(await throttledLogin.json())?.retryAfter).toBe(2);
  });

  test("login, logout, unlock, password change, and recovery reset follow contract (S9, U8 to U20)", async ({
    sql,
    server,
  }) => {
    const { user, session: firstSession } = await setupAdmin(server);
    const [initialRow] = await sql<{ recovery_key_made_at: Date }[]>`
      select recovery_key_made_at from users where id = ${firstSession.userId}`;
    expect(initialRow?.recovery_key_made_at).toEqual(server.now());

    // Non-32-byte proof is rejected with 400 bad-request (E3).
    const shortProof = await server.request("/login", {
      method: "POST",
      body: { username: user.username, proof: encodeBase64(randomBytes(16)) },
    });
    expect(shortProof.status).toBe(400);

    // Login succeeds and returns wrapped keys (U11, E5).
    const login = await server.request("/login", {
      method: "POST",
      body: { username: user.username, proof: user.proof },
    });
    expect(login.status).toBe(200);
    const loggedIn = parseLoginAnswer(await login.json());
    expect(loggedIn?.wrappedKeys).toBe(user.wrappedKeys);
    expect(loggedIn?.serverName).toBe("The House");
    expect(loggedIn?.displayName).toBe("Alex");
    expect(loggedIn?.role).toBe("admin");

    // Unlock returns wrapped keys for signed-in user.
    const unlock = await server.request("/me/unlock", {
      method: "POST",
      token: loggedIn?.token,
      body: { proof: user.proof },
    });
    expect(unlock.status).toBe(200);
    expect(parseUnlockAnswer(await unlock.json())).toEqual({ wrappedKeys: user.wrappedKeys });

    // Wrong current password is refused on /me/password and /me/recovery-key (U12, U18).
    const wrongCurrent = encodeBase64(randomBytes(32));
    const badPwChange = await server.request("/me/password", {
      method: "POST",
      token: loggedIn?.token,
      body: {
        proof: wrongCurrent,
        newProof: encodeBase64(randomBytes(32)),
        wrappedKeys: encodeBase64(randomBytes(64)),
      },
    });
    expect(badPwChange.status).toBe(401);
    expect(parseRefusal(await badPwChange.json())?.error).toBe("wrong-password");

    const badRecRotate = await server.request("/me/recovery-key", {
      method: "POST",
      token: loggedIn?.token,
      body: {
        proof: wrongCurrent,
        recoveryProof: encodeBase64(randomBytes(32)),
        recoveryWrappedKeys: encodeBase64(randomBytes(64)),
      },
    });
    expect(badRecRotate.status).toBe(401);
    expect(parseRefusal(await badRecRotate.json())?.error).toBe("wrong-password");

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

    // Recovery returns recoveryWrappedKeys and reset replaces password while recovery key keeps working (U14, U15, S9).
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
    expect(resetSession?.serverName).toBe("The House");

    // Logging in with the reset password works (U14).
    const loginAfterReset = await server.request("/login", {
      method: "POST",
      body: { username: user.username, proof: resetProof },
    });
    expect(loginAfterReset.status).toBe(200);
    expect(parseLoginAnswer(await loginAfterReset.json())?.wrappedKeys).toBe(resetWrapped);

    // Old recovery key still works after reset (U14).
    const recoveryAgain = await server.request("/recovery", {
      method: "POST",
      body: { username: user.username, recoveryProof: user.recoveryProof },
    });
    expect(recoveryAgain.status).toBe(200);

    // Rotating recovery key updates recovery_key_made_at (U19), invalidates old key, and activates new key (U18).
    server.wait(60_000);
    const nextRecoveryProof = encodeBase64(randomBytes(32));
    const nextRecoveryWrapped = encodeBase64(randomBytes(105));
    const rotated = await server.request("/me/recovery-key", {
      method: "POST",
      token: resetSession?.token,
      body: { proof: resetProof, recoveryProof: nextRecoveryProof, recoveryWrappedKeys: nextRecoveryWrapped },
    });
    expect(rotated.status).toBe(204);

    const [updatedRow] = await sql<{ recovery_key_made_at: Date }[]>`
      select recovery_key_made_at from users where id = ${firstSession.userId}`;
    expect(updatedRow?.recovery_key_made_at).toEqual(server.now());

    const oldRecovery = await server.request("/recovery", {
      method: "POST",
      body: { username: user.username, recoveryProof: user.recoveryProof },
    });
    expect(oldRecovery.status).toBe(401);
    expect(parseRefusal(await oldRecovery.json())?.error).toBe("wrong-key");

    const newRecovery = await server.request("/recovery", {
      method: "POST",
      body: { username: user.username, recoveryProof: nextRecoveryProof },
    });
    expect(newRecovery.status).toBe(200);
    expect(parseRecoveryAnswer(await newRecovery.json())).toEqual({ recoveryWrappedKeys: nextRecoveryWrapped });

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

    // Other sessions remain valid after logging out one session (U20).
    const otherSessionStillValid = await server.request("/me/unlock", {
      method: "POST",
      token: firstSession.token,
      body: { proof: resetProof },
    });
    expect(otherSessionStillValid.status).toBe(200);
  });

  test("hides disabled state until valid credential is presented (U10, U17)", async ({ sql, server }) => {
    const { user, session } = await setupAdmin(server);
    await sql`update users set disabled = true where username = ${user.username}`;

    // Existing sessions of a disabled user are immediately refused with 403 disabled.
    const disabledSession = await server.request("/me/unlock", {
      method: "POST",
      token: session.token,
      body: { proof: user.proof },
    });
    expect(disabledSession.status).toBe(403);
    expect(parseRefusal(await disabledSession.json())?.error).toBe("disabled");

    const wrongPw = await server.request("/login", {
      method: "POST",
      body: { username: user.username, proof: encodeBase64(randomBytes(32)) },
    });
    expect(wrongPw.status).toBe(401);
    expect(parseRefusal(await wrongPw.json())?.error).toBe("wrong-password");

    const wrongRec = await server.request("/recovery", {
      method: "POST",
      body: { username: user.username, recoveryProof: encodeBase64(randomBytes(32)) },
    });
    expect(wrongRec.status).toBe(401);
    expect(parseRefusal(await wrongRec.json())?.error).toBe("wrong-key");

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

    const wrongReset = await server.request("/reset", {
      method: "POST",
      body: {
        username: user.username,
        recoveryProof: encodeBase64(randomBytes(32)),
        proof: encodeBase64(randomBytes(32)),
        wrappedKeys: encodeBase64(randomBytes(64)),
      },
    });
    expect(wrongReset.status).toBe(401);
    expect(parseRefusal(await wrongReset.json())?.error).toBe("wrong-key");

    const rightReset = await server.request("/reset", {
      method: "POST",
      body: {
        username: user.username,
        recoveryProof: user.recoveryProof,
        proof: encodeBase64(randomBytes(32)),
        wrappedKeys: encodeBase64(randomBytes(64)),
      },
    });
    expect(rightReset.status).toBe(403);
    expect(parseRefusal(await rightReset.json())?.error).toBe("disabled");

    // Re-enabling proves the disabled reset attempt did not mutate proof_hash.
    await sql`update users set disabled = false where username = ${user.username}`;
    const loginOriginal = await server.request("/login", {
      method: "POST",
      body: { username: user.username, proof: user.proof },
    });
    expect(loginOriginal.status).toBe(200);
  });

  test("handles deleted users as unknown on login and enforces the 7-day session lease (U8)", async ({
    sql,
    server,
  }) => {
    const { user, session } = await setupAdmin(server);
    await sql`update users set deleted_at = ${server.now()} where id = ${session.userId}`;

    // Login treats deleted users as unknown (U8).
    const login = await server.request("/login", {
      method: "POST",
      body: { username: user.username, proof: user.proof },
    });
    expect(login.status).toBe(404);
    expect(parseRefusal(await login.json())?.error).toBe("unknown-user");

    // Within the 7-day lease, an existing session gets 403 deleted.
    const withinLease = await server.request("/me/unlock", {
      method: "POST",
      token: session.token,
      body: { proof: user.proof },
    });
    expect(withinLease.status).toBe(403);
    expect(parseRefusal(await withinLease.json())?.error).toBe("deleted");

    // Once the 7-day lease expires, the session is treated as logged-out.
    server.wait(7 * 24 * 60 * 60 * 1000);
    const afterLease = await server.request("/me/unlock", {
      method: "POST",
      token: session.token,
      body: { proof: user.proof },
    });
    expect(afterLease.status).toBe(401);
    expect(parseRefusal(await afterLease.json())?.error).toBe("logged-out");
  });

  test("combines login and recovery failures in one 5-try 15-minute window and serializes races (U22)", async ({
    server,
  }) => {
    const { user } = await setupAdmin(server);
    const wrong = encodeBase64(randomBytes(32));

    // 3 wrong logins + 2 wrong recovery attempts exhaust the 5 free tries.
    for (let i = 0; i < 3; i++) {
      const res = await server.request("/login", { method: "POST", body: { username: user.username, proof: wrong } });
      expect(res.status).toBe(401);
    }
    for (let i = 0; i < 2; i++) {
      const res = await server.request("/recovery", {
        method: "POST",
        body: { username: user.username, recoveryProof: wrong },
      });
      expect(res.status).toBe(401);
    }

    // Verify exponential doubling schedule (2, 4, 8, 16, 32, 60, 60) through POST /login (U22).
    for (const expectedWait of [2, 4, 8, 16, 32, 60, 60]) {
      const blocked = await server.request("/login", {
        method: "POST",
        body: { username: user.username, proof: wrong },
      });
      expect(blocked.status).toBe(429);
      expect(parseRefusal(await blocked.json())?.retryAfter).toBe(expectedWait);

      server.wait(expectedWait * 1000);
      const nextWrong = await server.request("/login", {
        method: "POST",
        body: { username: user.username, proof: wrong },
      });
      expect(nextWrong.status).toBe(401);
    }

    // After 15 minutes the window expires cleanly.
    server.wait(15 * 60 * 1000);
    const responses = await server.atOnce(
      "users",
      Array.from(
        { length: 6 },
        (_, i) => () =>
          server.request("/login", {
            method: "POST",
            remoteAddress: `198.51.100.${i + 1}`,
            body: { username: user.username, proof: wrong },
          }),
      ),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([401, 401, 401, 401, 401, 429]);

    server.wait(2_000);
    const ok = await server.request("/login", {
      method: "POST",
      body: { username: user.username, proof: user.proof },
    });
    expect(ok.status).toBe(200);
  });
});

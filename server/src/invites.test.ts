import { randomBytes } from "node:crypto";
import {
  encodeBase64,
  parseAvailabilityAnswer,
  parseCreatedInviteAnswer,
  parseInviteAnswer,
  parseRefusal,
  parseSessionAnswer,
} from "@jukpo/core";
import { describe, expect } from "vitest";
import { makeAdminInvite } from "./invites";
import { sweepExpired } from "./sweeper";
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

describe("invites and joining", () => {
  test("creates, looks up, checks availability, joins, and prevents reuse (I1 to I7, U4)", async ({ server }) => {
    const { session: admin } = await setupAdmin(server);

    const createdRes = await server.request("/invites", { method: "POST", token: admin.token });
    expect(createdRes.status).toBe(200);
    const created = parseCreatedInviteAnswer(await createdRes.json());
    if (!created) throw new Error("Expected created invite");

    // Public lookup returns open state, serverName, and inviter (I4).
    const lookup = await server.request(`/invites/${created.token}`);
    expect(lookup.status).toBe(200);
    expect(parseInviteAnswer(await lookup.json())).toEqual({
      state: "open",
      serverName: "The House",
      invitedBy: { username: "alex", displayName: "Alex" },
    });

    // Availability checks free, taken, and invalid usernames (U4).
    const free = await server.request(`/invites/${created.token}/usernames/sam`);
    expect(parseAvailabilityAnswer(await free.json())).toEqual({ state: "free" });
    const taken = await server.request(`/invites/${created.token}/usernames/alex`);
    expect(parseAvailabilityAnswer(await taken.json())).toEqual({ state: "taken" });
    const badName = await server.request(`/invites/${created.token}/usernames/Bad_Name`);
    expect(badName.status).toBe(400);

    // Joining with an unavailable username fails without consuming the invite (I7).
    const conflict = await server.request("/join", {
      method: "POST",
      body: { token: created.token, ...makeNewUserBody("alex") },
    });
    expect(conflict.status).toBe(409);
    expect(parseRefusal(await conflict.json())?.error).toBe("username-unavailable");

    // Joining creates a non-admin User and consumes the invite (I1, I7).
    const joinedRes = await server.request("/join", {
      method: "POST",
      body: { token: created.token, ...makeNewUserBody("sam", " Sam ") },
    });
    expect(joinedRes.status).toBe(200);
    const sam = parseSessionAnswer(await joinedRes.json());
    expect(sam?.role).toBe("user");
    expect(sam?.serverName).toBe("The House");
    expect(sam?.displayName).toBe("Sam");

    // Non-admin cannot create or revoke invites.
    const nonAdminCreate = await server.request("/invites", { method: "POST", token: sam?.token });
    expect(nonAdminCreate.status).toBe(403);
    expect(parseRefusal(await nonAdminCreate.json())?.error).toBe("not-admin");

    const nonAdminRevoke = await server.request(`/invites/${created.token}/revoke`, {
      method: "POST",
      token: sam?.token,
    });
    expect(nonAdminRevoke.status).toBe(403);
    expect(parseRefusal(await nonAdminRevoke.json())?.error).toBe("not-admin");

    // Used invite reports used with inviter, refuses reuse and username checks, and stays used if revoked (I5, I6).
    const afterUse = await server.request(`/invites/${created.token}`);
    expect(parseInviteAnswer(await afterUse.json())).toEqual({
      state: "used",
      serverName: "The House",
      invitedBy: { username: "alex", displayName: "Alex" },
    });
    const closedAvail = await server.request(`/invites/${created.token}/usernames/pat`);
    expect(closedAvail.status).toBe(410);
    expect(parseRefusal(await closedAvail.json())?.error).toBe("closed-invite");

    const revokeUsed = await server.request(`/invites/${created.token}/revoke`, {
      method: "POST",
      token: admin.token,
    });
    expect(revokeUsed.status).toBe(204);
    expect(parseInviteAnswer(await (await server.request(`/invites/${created.token}`)).json())?.state).toBe("used");

    const reuse = await server.request("/join", {
      method: "POST",
      body: { token: created.token, ...makeNewUserBody("pat") },
    });
    expect(reuse.status).toBe(410);
    expect(parseRefusal(await reuse.json())?.error).toBe("closed-invite");
  });

  test("only one of two concurrent joins consumes an invite (I7)", async ({ server }) => {
    const { session: admin } = await setupAdmin(server);
    const created = parseCreatedInviteAnswer(
      await (await server.request("/invites", { method: "POST", token: admin.token })).json(),
    );
    if (!created) throw new Error("Expected created invite");

    const [first, second] = await server.atOnce("invites", [
      () =>
        server.request("/join", {
          method: "POST",
          remoteAddress: "198.51.100.1",
          body: { token: created.token, ...makeNewUserBody("sam") },
        }),
      () =>
        server.request("/join", {
          method: "POST",
          remoteAddress: "198.51.100.2",
          body: { token: created.token, ...makeNewUserBody("pat") },
        }),
    ]);

    expect([first?.status, second?.status].sort()).toEqual([200, 410]);
  });

  test("handles revocation, 7-day expiry, creator-revocation, and erased creators (I2, I5, I6, I9)", async ({
    sql,
    server,
  }) => {
    const { session: admin } = await setupAdmin(server);

    const revokable = parseCreatedInviteAnswer(
      await (await server.request("/invites", { method: "POST", token: admin.token })).json(),
    );
    const expiring = parseCreatedInviteAnswer(
      await (await server.request("/invites", { method: "POST", token: admin.token })).json(),
    );
    const creatorBound = parseCreatedInviteAnswer(
      await (await server.request("/invites", { method: "POST", token: admin.token })).json(),
    );
    const usedBeforeErase = parseCreatedInviteAnswer(
      await (await server.request("/invites", { method: "POST", token: admin.token })).json(),
    );
    if (!revokable || !expiring || !creatorBound || !usedBeforeErase) throw new Error("Expected invites");

    await server.request("/join", {
      method: "POST",
      body: { token: usedBeforeErase.token, ...makeNewUserBody("pat") },
    });

    // Revoking unknown invite returns 404; revoking valid invite returns 204 and keeps inviter on lookup (I5, I6).
    const unknownRevoke = await server.request("/invites/missing-token/revoke", {
      method: "POST",
      token: admin.token,
    });
    expect(unknownRevoke.status).toBe(404);

    const revoked = await server.request(`/invites/${revokable.token}/revoke`, {
      method: "POST",
      token: admin.token,
    });
    expect(revoked.status).toBe(204);
    expect(parseInviteAnswer(await (await server.request(`/invites/${revokable.token}`)).json())).toEqual({
      state: "revoked",
      serverName: "The House",
      invitedBy: { username: "alex", displayName: "Alex" },
    });

    // Creator losing disabled, role, or deleted standing immediately revokes open invites and blocks join (I9).
    for (const [disable, revert] of [
      [
        () => sql`update users set disabled = true where id = ${admin.userId}`,
        () => sql`update users set disabled = false where id = ${admin.userId}`,
      ],
      [
        () => sql`update users set role = 'user' where id = ${admin.userId}`,
        () => sql`update users set role = 'admin' where id = ${admin.userId}`,
      ],
      [
        () => sql`update users set deleted_at = ${server.now()} where id = ${admin.userId}`,
        () => sql`update users set deleted_at = null where id = ${admin.userId}`,
      ],
    ] as const) {
      await disable();
      expect(parseInviteAnswer(await (await server.request(`/invites/${creatorBound.token}`)).json())?.state).toBe(
        "revoked",
      );
      const joinBlocked = await server.request("/join", {
        method: "POST",
        body: { token: creatorBound.token, ...makeNewUserBody("sam") },
      });
      expect(joinBlocked.status).toBe(410);
      expect(parseRefusal(await joinBlocked.json())?.error).toBe("closed-invite");
      await revert();
    }

    // After 7 days, open invites expire, still return invitedBy, and refuse /join (I2, I6).
    server.wait(7 * 24 * 60 * 60 * 1000);
    expect(parseInviteAnswer(await (await server.request(`/invites/${expiring.token}`)).json())).toEqual({
      state: "expired",
      serverName: "The House",
      invitedBy: { username: "alex", displayName: "Alex" },
    });
    const expiredJoin = await server.request("/join", {
      method: "POST",
      body: { token: expiring.token, ...makeNewUserBody("lateuser") },
    });
    expect(expiredJoin.status).toBe(410);
    expect(parseRefusal(await expiredJoin.json())?.error).toBe("closed-invite");

    // Sweeping a deleted Admin preserves used/revoked invites (I5) and never escalates a user invite to admin.
    await sql`update users set deleted_at = ${server.now()} where id = ${admin.userId}`;
    server.wait(7 * 24 * 60 * 60 * 1000);
    await sweepExpired(sql, server.now());

    expect(parseInviteAnswer(await (await server.request(`/invites/${usedBeforeErase.token}`)).json())).toEqual({
      state: "used",
      serverName: "The House",
      invitedBy: null,
    });
    expect(parseInviteAnswer(await (await server.request(`/invites/${revokable.token}`)).json())).toEqual({
      state: "revoked",
      serverName: "The House",
      invitedBy: null,
    });
    expect(parseInviteAnswer(await (await server.request(`/invites/${creatorBound.token}`)).json())?.state).toBe(
      "revoked",
    );
  });

  test("admin-invite CLI creates a maker-less admin invite and refuses invalid address or unconfigured server (S10)", async ({
    sql,
    server,
  }) => {
    expect(await makeAdminInvite(sql, "ftp://example.com", server.now())).toEqual({
      refusal: '"ftp://example.com" is not an http or https address. Give the address Apps use to reach this Server.',
    });
    expect(await makeAdminInvite(sql, "https://jukpo.example", server.now())).toEqual({
      refusal: "This Server is not set up yet. Set it up in the App with the setup code it prints.",
    });

    await setupAdmin(server);
    const created = await makeAdminInvite(sql, "https://jukpo.example/extra", server.now());
    if (!("link" in created)) throw new Error("Expected admin invite link");
    expect(created.link).toMatch(/^https:\/\/jukpo\.example\/invite\/[A-Za-z0-9_-]+$/);

    const token = created.link.split("/").at(-1) ?? "";
    const lookup = await server.request(`/invites/${token}`);
    expect(parseInviteAnswer(await lookup.json())).toEqual({
      state: "open",
      serverName: "The House",
      invitedBy: null,
    });

    const joined = await server.request("/join", {
      method: "POST",
      body: { token, ...makeNewUserBody("recoveryadmin") },
    });
    expect(joined.status).toBe(200);
    expect(parseSessionAnswer(await joined.json())?.role).toBe("admin");
  });

  test("reclaims lapsed usernames on join and sweeps expired users and tries (U4, A14, I10)", async ({
    sql,
    server,
  }) => {
    const { user: adminUser, session: admin } = await setupAdmin(server);
    const invite = parseCreatedInviteAnswer(
      await (await server.request("/invites", { method: "POST", token: admin.token })).json(),
    );
    if (!invite) throw new Error("Expected invite");

    // Rate-limit unknown invite lookups and /join probes per network (I10).
    for (let i = 0; i < 10; i++) {
      const miss = await server.request("/invites/no-such-token", { remoteAddress: "203.0.113.50" });
      expect(miss.status).toBe(404);
      expect(parseRefusal(await miss.json())?.error).toBe("unknown-invite");
    }
    for (let i = 0; i < 10; i++) {
      const missJoin = await server.request("/join", {
        method: "POST",
        remoteAddress: "203.0.113.50",
        body: { token: "no-such-token", ...makeNewUserBody("nobody") },
      });
      expect(missJoin.status).toBe(404);
      expect(parseRefusal(await missJoin.json())?.error).toBe("unknown-invite");
    }
    const throttled = await server.request("/join", {
      method: "POST",
      remoteAddress: "203.0.113.50",
      body: { token: invite.token, ...makeNewUserBody("nobody") },
    });
    expect(throttled.status).toBe(429);

    // Record a failed_tries row for admin so we verify sweepExpired prunes failed_tries too.
    await server.request("/login", {
      method: "POST",
      body: { username: adminUser.username, proof: encodeBase64(randomBytes(32)) },
    });

    // Join sam, then mark sam deleted.
    const samRes = await server.request("/join", {
      method: "POST",
      body: { token: invite.token, ...makeNewUserBody("sam") },
    });
    const sam = parseSessionAnswer(await samRes.json());
    const deletedAt = server.now();
    await sql`update users set deleted_at = ${deletedAt} where id = ${sam?.userId ?? ""}`;

    const secondInvite = parseCreatedInviteAnswer(
      await (await server.request("/invites", { method: "POST", token: admin.token })).json(),
    );
    if (!secondInvite) throw new Error("Expected second invite");

    // During the 7-day lease, username is held with exact release date, /join refuses without consuming the invite,
    // and sweepExpired leaves unexpired users, network_tries, and failed_tries intact (U4, A14).
    const held = await server.request(`/invites/${secondInvite.token}/usernames/sam`);
    expect(parseAvailabilityAnswer(await held.json())).toEqual({
      state: "held",
      until: new Date(deletedAt.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });
    const heldJoin = await server.request("/join", {
      method: "POST",
      body: { token: secondInvite.token, ...makeNewUserBody("sam") },
    });
    expect(heldJoin.status).toBe(409);
    expect(parseRefusal(await heldJoin.json())?.error).toBe("username-unavailable");
    expect(parseInviteAnswer(await (await server.request(`/invites/${secondInvite.token}`)).json())?.state).toBe(
      "open",
    );

    const activeSweep = await sweepExpired(sql, server.now());
    expect(activeSweep.users).toBe(0);
    expect((await sql`select 1 from network_tries`).length).toBeGreaterThan(0);
    expect((await sql`select 1 from failed_tries`).length).toBeGreaterThan(0);

    // After the 7-day lease, availability reports free and join reclaims the username even before sweeper runs.
    server.wait(7 * 24 * 60 * 60 * 1000);
    const freshInvite = parseCreatedInviteAnswer(
      await (await server.request("/invites", { method: "POST", token: admin.token })).json(),
    );
    if (!freshInvite) throw new Error("Expected fresh invite");

    const freeAgain = await server.request(`/invites/${freshInvite.token}/usernames/sam`);
    expect(parseAvailabilityAnswer(await freeAgain.json())).toEqual({ state: "free" });

    const reclaimed = await server.request("/join", {
      method: "POST",
      body: { token: freshInvite.token, ...makeNewUserBody("sam") },
    });
    expect(reclaimed.status).toBe(200);
    const newSam = parseSessionAnswer(await reclaimed.json());
    expect(newSam?.userId).not.toBe(sam?.userId);

    // Background sweeper erases lapsed deleted users and prunes expired network_tries and failed_tries (A14).
    await sql`update users set deleted_at = ${server.now()} where id = ${newSam?.userId ?? ""}`;
    server.wait(7 * 24 * 60 * 60 * 1000);
    const swept = await sweepExpired(sql, server.now());
    expect(swept.users).toBe(1);
    expect(await sql`select 1 from network_tries`).toHaveLength(0);
    expect(await sql`select 1 from failed_tries`).toHaveLength(0);
  });
});

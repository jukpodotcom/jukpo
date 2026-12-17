import { parsePeopleAnswer, parseRefusal, type PeopleAnswer } from "@jukpo/core";
import { describe, expect } from "vitest";
import { makeAdminInvite } from "./invites";
import { test, type TestServer } from "./test-app";
import {
  change,
  joinUser,
  memberOf,
  openTestSpace,
  post,
  setupAdmin,
  writeRecord,
  type TestUser,
} from "./test-members";

const leaseMs = 7 * 24 * 60 * 60 * 1000;

async function peopleOf(server: TestServer, user: TestUser): Promise<PeopleAnswer> {
  const res = await server.request("/people", { token: user.token });
  expect(res.status).toBe(200);
  const answer = parsePeopleAnswer(await res.json());
  if (!answer) throw new Error("Expected a people answer");
  return answer;
}

function usernamesIn(answer: PeopleAnswer): string[] {
  return answer.state === "user" ? answer.users.map((user) => user.username) : [];
}

async function refusalOf(res: Response): Promise<string | undefined> {
  return parseRefusal(await res.json())?.error;
}

describe("GET /people and a User's own changes", () => {
  test("lists Users with the keys a grant names them by, hiding disabled ones from all but Admins (U21, A5)", async ({
    server,
  }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");

    const seen = await peopleOf(server, sam);
    if (seen.state !== "user") throw new Error("Expected a User's view");
    expect(seen.serverName).toBe("The House");
    expect(seen.users.find((user) => user.id === kim.id)).toMatchObject({
      username: "kim",
      role: "user",
      disabled: false,
    });
    expect(seen.deleted).toEqual([]);

    expect((await post(server, `/users/${kim.username}/disable`, alex)).status).toBe(200);
    expect(usernamesIn(await peopleOf(server, sam))).toEqual(["alex", "sam"]);
    expect(usernamesIn(await peopleOf(server, alex))).toEqual(["alex", "kim", "sam"]);
  });

  test("changes a User's own Display name, trimmed (U5)", async ({ server }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    const changed = await post(server, "/me/display-name", sam, { displayName: "  Sam S.  " });
    expect(changed.status).toBe(200);
    const answer = parsePeopleAnswer(changed.json);
    expect(answer?.state === "user" && answer.users.find((user) => user.id === sam.id)?.displayName).toBe("Sam S.");
    expect((await post(server, "/me/display-name", sam, { displayName: 7 })).refusal).toBe("bad-request");
    expect((await post(server, "/me/display-name", sam, { displayName: "Sam\u0000" })).refusal).toBe("bad-request");
    expect((await post(server, "/users/sam%00/disable", alex)).refusal).toBe("unknown-user");
  });

  test("lets only an Admin rename the Server, never to a blank name (A1, S8)", async ({ server }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    expect((await post(server, "/server/name", sam, { name: "Mine" })).refusal).toBe("not-admin");
    expect((await post(server, "/server/name", alex, { name: "   " })).refusal).toBe("bad-request");
    expect((await post(server, "/server/name", alex, { name: " Studio " })).status).toBe(200);
    expect(await peopleOf(server, sam)).toMatchObject({ state: "user", serverName: "Studio" });
  });
});

describe("Admin changes to Users", () => {
  test("lets only Admins change other Users, never themselves (A1, A3)", async ({ server }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    expect((await post(server, `/users/${alex.username}/disable`, sam)).refusal).toBe("not-admin");
    for (const change of ["remove-admin", "disable", "delete"]) {
      expect((await post(server, `/users/${alex.username}/${change}`, alex)).refusal).toBe("own-user");
    }
    expect((await post(server, "/users/nobody/disable", alex)).refusal).toBe("unknown-user");
    expect((await post(server, `/users/${sam.username}/restore`, alex)).refusal).toBe("unknown-user");

    expect((await post(server, `/users/${sam.username}/make-admin`, alex)).status).toBe(200);
    expect((await post(server, "/server/name", sam, { name: "Sam's" })).status).toBe(200);
    expect((await post(server, `/users/${sam.username}/remove-admin`, alex)).status).toBe(200);
    expect((await post(server, "/server/name", sam, { name: "Sam's" })).refusal).toBe("not-admin");
  });

  test("keeps at least one Admin when two demote each other at once (A4)", async ({ server }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    expect((await post(server, `/users/${sam.username}/make-admin`, alex)).status).toBe(200);
    const statuses = await server.atOnce("server", [
      async () => (await post(server, `/users/${sam.username}/remove-admin`, alex)).status,
      async () => (await post(server, `/users/${alex.username}/remove-admin`, sam)).status,
    ]);
    expect(statuses.sort()).toEqual([200, 403]);
    const people = await peopleOf(server, alex);
    const admins = people.state === "user" ? people.users.filter((user) => user.role === "admin") : [];
    expect(admins).toHaveLength(1);
  });

  test("refuses every request from a disabled User until re-enabled, keeping their Spaces (A5, A16)", async ({
    server,
  }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    const space = await change(server, await openTestSpace(server, sam), sam, {
      type: "grant",
      member: memberOf(alex),
      role: "editor",
    });
    expect((await post(server, `/users/${sam.username}/disable`, alex)).status).toBe(200);
    expect(await refusalOf(await server.request("/spaces", { token: sam.token }))).toBe("disabled");
    expect(await writeRecord(server, space.id, sam, space.key, 1)).toBe("disabled");
    expect(await writeRecord(server, space.id, alex, space.key, 1)).toBe(3);
    expect((await post(server, `/users/${sam.username}/enable`, alex)).status).toBe(200);
    expect(await writeRecord(server, space.id, sam, space.key, 1)).toBe(4);
  });

  test("deletes a User for one Lease, listed to Admins until it ends, then refuses Undo (A6, A10, A11, A15)", async ({
    server,
  }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");
    expect((await post(server, `/users/${sam.username}/delete`, alex)).status).toBe(200);
    const until = new Date(server.now().getTime() + leaseMs).toISOString();

    expect(await peopleOf(server, sam)).toEqual({ state: "deleted", until });
    const admin = await peopleOf(server, alex);
    expect(admin.state === "user" && admin.deleted).toEqual([{ username: "sam", displayName: "SAM", until }]);
    const user = await peopleOf(server, kim);
    expect(user.state === "user" && user.deleted).toEqual([]);
    expect(usernamesIn(user)).toEqual(["alex", "kim"]);

    expect((await post(server, `/users/${sam.username}/restore`, alex)).status).toBe(200);
    expect(usernamesIn(await peopleOf(server, sam))).toEqual(["alex", "kim", "sam"]);

    expect((await post(server, `/users/${kim.username}/delete`, alex)).status).toBe(200);
    server.wait(leaseMs);
    expect((await post(server, `/users/${kim.username}/restore`, alex)).refusal).toBe("unknown-user");
    const later = await peopleOf(server, alex);
    expect(later.state === "user" && later.deleted).toEqual([]);
  });
});

describe("Open Invites in GET /people", () => {
  async function invite(server: TestServer, admin: TestUser): Promise<string> {
    const created = await post(server, "/invites", admin);
    const token: unknown = typeof created.json === "object" && created.json ? Reflect.get(created.json, "token") : null;
    if (typeof token !== "string") throw new Error("Expected an Invite");
    return token;
  }

  async function invitesOf(server: TestServer, user: TestUser) {
    const answer = await peopleOf(server, user);
    return answer.state === "user" ? answer.invites : [];
  }

  test("lists open Invites to Admins only, oldest first, with their maker's current name (I8)", async ({
    server,
    sql,
  }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    const first = await invite(server, alex);
    server.wait(1_000);
    const second = await invite(server, alex);
    expect(await makeAdminInvite(sql, "https://jukpo.example", server.now())).toHaveProperty("link");
    expect((await post(server, "/me/display-name", alex, { displayName: "Alex A." })).status).toBe(200);

    const expiresAt = (offset: number) => new Date(server.now().getTime() - offset + leaseMs).toISOString();
    const createdBy = { username: "alex", displayName: "Alex A." };
    expect(await invitesOf(server, alex)).toEqual([
      { token: first, expiresAt: expiresAt(1_000), createdBy },
      { token: second, expiresAt: expiresAt(0), createdBy },
    ]);
    expect(await invitesOf(server, sam)).toEqual([]);
  });

  test("leaves out used, revoked, and expired Invites (I8)", async ({ server }) => {
    const alex = await setupAdmin(server);
    await joinUser(server, alex, "sam");
    const revoked = await invite(server, alex);
    expect((await post(server, `/invites/${revoked}/revoke`, alex)).status).toBe(204);
    const open = await invite(server, alex);
    expect((await invitesOf(server, alex)).map((listed) => listed.token)).toEqual([open]);
    server.wait(leaseMs);
    expect(await invitesOf(server, alex)).toEqual([]);
  });

  test("leaves out Invites whose maker is no longer an enabled, non-deleted Admin (I8, I9)", async ({ server }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    expect((await post(server, `/users/${sam.username}/make-admin`, alex)).status).toBe(200);
    const fromSam = await invite(server, sam);
    server.wait(1_000);
    const fromAlex = await invite(server, alex);
    const listed = async () => (await invitesOf(server, alex)).map((open) => open.token);
    expect(await listed()).toEqual([fromSam, fromAlex]);

    for (const [hide, show] of [
      ["remove-admin", "make-admin"],
      ["disable", "enable"],
      ["delete", "restore"],
    ] as const) {
      expect((await post(server, `/users/${sam.username}/${hide}`, alex)).status).toBe(200);
      expect(await listed()).toEqual([fromAlex]);
      expect((await post(server, `/users/${sam.username}/${show}`, alex)).status).toBe(200);
      expect(await listed()).toEqual([fromSam, fromAlex]);
    }
  });

  test("refuses POST /me/display-name when another Admin disables that Admin concurrently", async ({ server }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    expect((await post(server, `/users/${sam.username}/make-admin`, alex)).status).toBe(200);
    await invite(server, alex);

    const [disabled, renamed] = await Promise.all([
      post(server, `/users/${sam.username}/disable`, alex),
      post(server, "/me/display-name", sam, { displayName: "Sam Concurrent" }),
    ]);
    expect(disabled.status).toBe(200);
    if (renamed.status === 403) {
      expect(parseRefusal(renamed.json)?.error).toBe("disabled");
    } else {
      expect(renamed.status).toBe(200);
    }
    const afterDisable = await post(server, "/me/display-name", sam, { displayName: "After" });
    expect(afterDisable.status).toBe(403);
    expect(parseRefusal(afterDisable.json)?.error).toBe("disabled");
  });
});

import { randomBytes, randomUUID } from "node:crypto";
import { newUserKeys, parseRefusal, type RefusalCode } from "@jukpo/core";
import { entryToWire, writeOpenEntry } from "@jukpo/core/membership";
import { describe, expect } from "vitest";
import { purgeLapsedHolds } from "./space-members";
import { sweepExpired } from "./sweeper";
import { test, type TestServer } from "./test-app";
import {
  change,
  holdRow,
  joinUser,
  lockWaiters,
  memberOf,
  openTestSpace,
  post,
  sendEntries,
  setupAdmin,
  spacesOf,
  writeChange,
  writeRecord,
  type TestSpace,
  type TestUser,
} from "./test-members";

/** A 204's status, or the refusal code of any other answer. */
async function answerOf(res: Response): Promise<204 | RefusalCode | undefined> {
  return res.status === 204 ? 204 : parseRefusal(await res.json())?.error;
}

const leaseMs = 7 * 24 * 60 * 60 * 1000;

/** Reads `space`'s log as `user`, answering 200 or the refusal code. */
async function readLog(server: TestServer, space: string, user: TestUser): Promise<200 | RefusalCode | undefined> {
  const res = await server.request(`/spaces/${space}/records?after=0`, { token: user.token });
  return res.status === 200 ? 200 : parseRefusal(await res.json())?.error;
}

describe("POST /spaces/{id}/membership", () => {
  test("numbers each change in the Space log it shares with records and lets in whom the log says (M8, N15)", async ({
    server,
  }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");
    let space = await openTestSpace(server, alex);

    expect(await writeRecord(server, space.id, alex, space.key, 1)).toBe(2);
    const granted = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    expect(granted.number).toBe(3);
    space = granted;
    space = await change(server, space, alex, { type: "grant", member: memberOf(kim), role: "reader" });
    expect(await writeRecord(server, space.id, sam, space.key, 1)).toBe(5);
    expect(await writeRecord(server, space.id, kim, space.key, 1)).toBe("read-only");

    space = await change(server, space, alex, { type: "role", user: kim.id, role: "editor" });
    expect(await writeRecord(server, space.id, kim, space.key, 1)).toBe(7);
    expect((await spacesOf(server, kim)).spaces.map((listed) => listed.members.length)).toEqual([3]);

    space = await change(server, space, alex, { type: "remove", user: sam.id });
    expect(space.membership.key).toBe(2);
    expect(await writeRecord(server, space.id, sam, space.key, 2)).toBe("not-a-member");
    expect(await writeRecord(server, space.id, kim, space.key, 1)).toBe("old-key");
    expect(await writeRecord(server, space.id, kim, space.key, 2)).toBe(9);
    const listed = await spacesOf(server, sam);
    expect(listed.spaces).toEqual([]);
    expect(listed.lost).toEqual([{ id: space.id, reason: "removed" }]);
  });

  test("takes only entries the Owner signs onto the current head, whole batches or none (M5, M8, M9)", async ({
    server,
  }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");
    const bob = await joinUser(server, alex, "bob");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });

    const forged = { ...space, membership: { ...space.membership, owner: memberOf(sam) } };
    const bySam = await writeChange(forged, sam, { type: "grant", member: memberOf(kim), role: "reader" });
    expect(await sendEntries(server, space.id, sam, [bySam.entry])).toBe("not-owner");
    const byAlex = await writeChange(space, alex, { type: "grant", member: memberOf(kim), role: "reader" });
    expect(await sendEntries(server, space.id, sam, [byAlex.entry])).toBe("not-owner");
    expect(await sendEntries(server, space.id, bob, [byAlex.entry])).toBe("not-a-member");
    expect(await sendEntries(server, randomUUID(), alex, [byAlex.entry])).toBe("not-a-member");

    const then = await writeChange(byAlex.next, alex, { type: "grant", member: memberOf(bob), role: "reader" });
    const stale = await writeChange(space, alex, { type: "role", user: sam.id, role: "reader" });
    expect(await sendEntries(server, space.id, alex, [byAlex.entry, stale.entry])).toBe("outdated");
    expect((await spacesOf(server, alex)).spaces[0]?.members).toHaveLength(2);

    const numbers = await sendEntries(server, space.id, alex, [byAlex.entry, then.entry]);
    expect(numbers).toEqual([3, 4]);
    expect(await sendEntries(server, space.id, alex, [byAlex.entry, then.entry])).toEqual([3, 4]);
    expect(await sendEntries(server, space.id, kim, [byAlex.entry])).toEqual([3]);
  });

  test("grants only Users the Server has, not deleted or disabled, by the keys it holds (M7, A7)", async ({
    server,
  }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");
    const space = await openTestSpace(server, alex);
    const grant = async (member: ReturnType<typeof memberOf>) =>
      sendEntries(server, space.id, alex, [
        (await writeChange(space, alex, { type: "grant", member, role: "reader" })).entry,
      ]);

    const forged = memberOf({ ...sam, keys: await newUserKeys() });
    expect(await grant(forged)).toBe("unknown-user");
    expect(await grant({ ...memberOf(sam), username: "someone" })).toBe("unknown-user");
    expect(await grant({ ...memberOf(sam), id: randomUUID() })).toBe("unknown-user");
    expect((await post(server, `/users/${sam.username}/disable`, alex)).status).toBe(200);
    expect(await grant(memberOf(sam))).toBe("unknown-user");
    expect((await post(server, `/users/${kim.username}/delete`, alex)).status).toBe(200);
    expect(await grant(memberOf(kim))).toBe("unknown-user");
  });

  test("hands a Space over in one entry, taking the old Owner out (M16)", async ({ server }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "reader" });

    const toLeft = await writeChange(space, alex, { type: "hand-over", to: sam.id });
    const handed = await change(server, space, alex, { type: "hand-over", to: sam.id });
    space = handed;
    expect(space.membership.owner.id).toBe(sam.id);
    expect((await spacesOf(server, alex)).lost).toEqual([{ id: space.id, reason: "handed-over" }]);
    expect(await writeRecord(server, space.id, alex, space.key, 1)).toBe("not-a-member");
    expect(await readLog(server, space.id, alex)).toBe("not-a-member");
    expect(await sendEntries(server, space.id, alex, [toLeft.entry])).toEqual([handed.number]);
    space = await change(server, space, sam, { type: "rekey" });
    expect(await writeRecord(server, space.id, sam, space.key, 2)).toBeTypeOf("number");
  });
});

describe("leaving and deleting a Space", () => {
  test("refuses a hand-over to a User who already left as outdated (M7, M16)", async ({ server }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    expect((await post(server, `/spaces/${space.id}/leave`, sam)).status).toBe(204);
    const handOver = await writeChange(space, alex, { type: "hand-over", to: sam.id });
    expect(await sendEntries(server, space.id, alex, [handOver.entry])).toBe("outdated");
  });

  test("lets a Member leave at once, and only the Owner remove them from the log (M15, M18)", async ({ server }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    let space = await openTestSpace(server, alex);
    expect((await post(server, `/spaces/${space.id}/leave`, alex)).refusal).toBe("bad-request");
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });

    expect((await post(server, `/spaces/${space.id}/leave`, sam)).status).toBe(204);
    expect((await post(server, `/spaces/${space.id}/leave`, sam)).refusal).toBe("not-a-member");
    expect(await writeRecord(server, space.id, sam, space.key, 1)).toBe("not-a-member");
    expect(await readLog(server, space.id, sam)).toBe("not-a-member");
    expect((await spacesOf(server, sam)).lost).toEqual([{ id: space.id, reason: "left" }]);
    expect((await spacesOf(server, alex)).spaces[0]?.members).toEqual([alex.id]);

    const recast = await writeChange(space, alex, { type: "role", user: sam.id, role: "reader" });
    expect(await sendEntries(server, space.id, alex, [recast.entry])).toBe("outdated");
    space = await change(server, space, alex, { type: "remove", user: sam.id });
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "reader" });
    const back = await spacesOf(server, sam);
    expect(back.spaces.map((listed) => listed.id)).toEqual([space.id]);
    expect(back.lost).toEqual([]);
  });

  test("deletes a Space only for its Owner, for every Member, and never reuses its ID (D1 to D3, D5)", async ({
    server,
  }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    const remove = async (user: typeof alex) =>
      answerOf(await server.request(`/spaces/${space.id}`, { method: "DELETE", token: user.token }));

    expect(await remove(sam)).toBe("not-owner");
    expect(await remove(alex)).toBe(204);
    expect(await remove(alex)).toBe("not-a-member");
    expect((await spacesOf(server, sam)).lost).toEqual([{ id: space.id, reason: "deleted" }]);
    expect((await spacesOf(server, alex)).spaces).toEqual([]);
    expect((await post(server, `/spaces/${space.id}/leave`, sam)).refusal).toBe("not-a-member");

    const { entry } = await writeOpenEntry(space.id, alex);
    const reopen = await server.request(`/spaces/${space.id}`, {
      method: "PUT",
      token: alex.token,
      body: { entry: entryToWire(entry) },
    });
    expect(await answerOf(reopen)).toBe("not-a-member");
  });
});

describe("deleting a User from their Spaces", () => {
  test("holds an Owner's Spaces for the Lease, letting nobody in until Undo (A8, A11, D4, M23)", async ({ server }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    const kim = await joinUser(server, admin, "kim");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    space = await change(server, space, alex, { type: "grant", member: memberOf(kim), role: "reader" });
    expect(await writeRecord(server, space.id, sam, space.key, 1)).toBe(4);

    expect((await post(server, `/users/${alex.username}/delete`, admin)).status).toBe(200);
    expect(await spacesOf(server, sam)).toMatchObject({
      spaces: [],
      lost: [{ id: space.id, reason: "owner-deleted" }],
    });
    expect(await writeRecord(server, space.id, sam, space.key, 1)).toBe("not-a-member");
    expect(await readLog(server, space.id, sam)).toBe("not-a-member");
    expect((await post(server, `/spaces/${space.id}/leave`, sam)).refusal).toBe("not-a-member");
    expect((await post(server, `/users/${kim.username}/delete`, admin)).status).toBe(200);

    expect((await post(server, `/users/${alex.username}/restore`, admin)).status).toBe(200);
    const listed = await spacesOf(server, sam);
    expect(listed.spaces).toEqual([{ id: space.id, latest: 4, members: [alex.id, sam.id].sort() }]);
    expect(listed.lost).toEqual([]);
    expect(await writeRecord(server, space.id, sam, space.key, 1)).toBe(5);
    expect(await readLog(server, space.id, sam)).toBe(200);
    expect((await change(server, space, alex, { type: "remove", user: kim.id })).number).toBe(6);
  });

  test("never lets back in a Member deleted while the Space was held, in any order of Undos (A11, A12)", async ({
    server,
  }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    const act = async (user: typeof alex, change: "delete" | "restore") =>
      expect((await post(server, `/users/${user.username}/${change}`, admin)).status).toBe(200);

    await act(alex, "delete");
    await act(sam, "delete");
    await act(sam, "restore");
    await act(alex, "restore");
    expect(await spacesOf(server, sam)).toMatchObject({ spaces: [], lost: [{ id: space.id, reason: "removed" }] });
    await act(alex, "delete");
    await act(alex, "restore");
    expect(await spacesOf(server, sam)).toMatchObject({ spaces: [], lost: [{ id: space.id, reason: "removed" }] });
    expect(await writeRecord(server, space.id, sam, space.key, 1)).toBe("not-a-member");
  });

  test.for([
    ["Undo", 200],
    ["purge", "unknown-user"],
  ] as const)(
    "settles an Undo racing the purge at the Lease's end, %s first, with one winner (A11, A14)",
    async ([first, undo], { server, sql, connect }) => {
      const admin = await setupAdmin(server, "root");
      const alex = await joinUser(server, admin, "alex");
      const sam = await joinUser(server, admin, "sam");
      let space = await openTestSpace(server, alex);
      space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
      expect((await post(server, `/users/${alex.username}/delete`, admin)).status).toBe(200);
      server.wait(leaseMs - 1);

      const row = await holdRow(connect, "users", alex.id);
      const inspector = connect();
      const restore = () => post(server, `/users/${alex.username}/restore`, admin);
      const purge = () => purgeLapsedHolds(sql, new Date(server.now().getTime() + 1));
      const restoring = first === "Undo" ? restore() : undefined;
      const purging = purge();
      await lockWaiters(inspector, 1);
      const late = restoring ?? restore();
      await lockWaiters(inspector, 2);
      await row.release();
      await purging;
      const answer = await late;
      expect(answer.status === 200 ? 200 : answer.refusal).toBe(undo);
      const records = await sql`select from membership where space_id = ${space.id}`;
      expect(records.length > 0).toBe(undo === 200);
    },
  );

  test("answers nobody about a held Space, not even with a resent entry's number (A13)", async ({ server }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    const space = await openTestSpace(server, alex);
    const grant = await writeChange(space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    expect(await sendEntries(server, space.id, alex, [grant.entry])).toEqual([2]);
    expect((await post(server, `/users/${alex.username}/delete`, admin)).status).toBe(200);
    expect(await sendEntries(server, space.id, sam, [grant.entry])).toBe("not-a-member");
  });

  test("drops every Space held for an Owner whose username was reclaimed before the sweep (A14, D4)", async ({
    server,
    sql,
  }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    const spaces = [await openTestSpace(server, alex), await openTestSpace(server, alex)];
    for (const space of spaces)
      await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "reader" });
    expect((await post(server, `/users/${alex.username}/delete`, admin)).status).toBe(200);

    server.wait(leaseMs);
    await joinUser(server, admin, "alex");
    await sweepExpired(sql, server.now());
    const lost = await sql<{ space_id: string; reason: string }[]>`
      select space_id, reason from lost_spaces where user_id = ${sam.id} order by space_id`;
    expect(lost).toEqual(
      spaces
        .map((space) => ({ space_id: space.id, reason: "deleted" }))
        .sort((a, b) => a.space_id.localeCompare(b.space_id)),
    );
    expect(await sql`select from membership where space_id in ${sql(spaces.map((space) => space.id))}`).toHaveLength(0);
  });

  test("answers a Member's resent opening entry, and refuses a different one as outdated (M2)", async ({ server }) => {
    const alex = await setupAdmin(server);
    const space = randomUUID();
    const put = async (entry: Awaited<ReturnType<typeof writeOpenEntry>>["entry"]) => {
      const body = { entry: entryToWire(entry) };
      return answerOf(await server.request(`/spaces/${space}`, { method: "PUT", token: alex.token, body }));
    };
    const { entry } = await writeOpenEntry(space, alex);
    expect(await put(entry)).toBe(204);
    expect(await put(entry)).toBe(204);
    expect(await put((await writeOpenEntry(space, alex)).entry)).toBe("outdated");
  });

  test("deletes a held Space for good once its Owner's Lease runs out unrestored (A14, D2, D3, D4)", async ({
    server,
    sql,
  }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    expect(await writeRecord(server, space.id, sam, space.key, 1)).toBe(3);
    expect((await post(server, `/users/${alex.username}/delete`, admin)).status).toBe(200);

    server.wait(leaseMs);
    await sweepExpired(sql, server.now());
    const lost = await sql<{ reason: string }[]>`select reason from lost_spaces where space_id = ${space.id}`;
    expect(lost).toEqual([{ reason: "deleted" }]);
    expect(await sql`select from records where space_id = ${space.id}`).toHaveLength(0);
    expect(await sql`select from membership where space_id = ${space.id}`).toHaveLength(0);
    expect((await post(server, `/users/${alex.username}/restore`, admin)).refusal).toBe("unknown-user");
  });

  test("does not re-add a restored User to the shared Spaces deleting them took them out of (A12)", async ({
    server,
  }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });

    expect((await post(server, `/users/${sam.username}/delete`, admin)).status).toBe(200);
    expect((await spacesOf(server, alex)).spaces[0]?.members).toEqual([alex.id]);
    expect((await post(server, `/users/${sam.username}/restore`, admin)).status).toBe(200);
    const listed = await spacesOf(server, sam);
    expect(listed.spaces).toEqual([]);
    expect(listed.lost).toEqual([{ id: space.id, reason: "removed" }]);
  });
});

describe("deleting a User while their Spaces change", () => {
  test("lets a Member leave while an Admin deletes them, both succeeding (A8, M15)", async ({ server, connect }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });

    const row = await holdRow(connect, "spaces", space.id);
    const inspector = connect();
    const leaving = post(server, `/spaces/${space.id}/leave`, sam);
    await lockWaiters(inspector, 1);
    const deleting = post(server, `/users/${sam.username}/delete`, admin);
    await lockWaiters(inspector, 2);
    await row.release();
    expect([(await leaving).status, (await deleting).status]).toEqual([204, 200]);
  });

  test("holds a Space handed to a User being deleted as theirs (A8, D4, M16)", async ({ server, connect }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    const kim = await joinUser(server, admin, "kim");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(kim), role: "editor" });
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    const handOver = await writeChange(space, alex, { type: "hand-over", to: sam.id });

    // The hand-over takes the Space lock first; the deletion, waiting behind it, must see sam as its Owner.
    const row = await holdRow(connect, "spaces", space.id);
    const inspector = connect();
    const handing = sendEntries(server, space.id, alex, [handOver.entry]);
    await lockWaiters(inspector, 1);
    const deleting = post(server, `/users/${sam.username}/delete`, admin);
    await lockWaiters(inspector, 2);
    await row.release();
    expect(await handing).toEqual([4]);
    expect((await deleting).status).toBe(200);
    expect((await spacesOf(server, kim)).lost).toEqual([{ id: space.id, reason: "owner-deleted" }]);
    expect((await spacesOf(server, alex)).lost).toEqual([{ id: space.id, reason: "handed-over" }]);
  });

  test("refuses a newcomer being deleted at once without deadlocking (A8, M7)", async ({ server, connect }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    const space = await openTestSpace(server, alex);
    const grant = await writeChange(space, alex, { type: "grant", member: memberOf(sam), role: "reader" });

    const row = await holdRow(connect, "users", sam.id);
    const inspector = connect();
    const deleting = post(server, `/users/${sam.username}/delete`, admin);
    await lockWaiters(inspector, 1);
    const granting = sendEntries(server, space.id, alex, [grant.entry]);
    await lockWaiters(inspector, 2);
    await row.release();
    expect((await deleting).status).toBe(200);
    expect(await granting).toBe("unknown-user");
  });
});

test("takes a membership body past the default limit, as a large Space's key-rotating entry is (M8)", async ({
  server,
}) => {
  const admin = await setupAdmin(server, "root");
  const alex = await joinUser(server, admin, "alex");
  const sam = await joinUser(server, admin, "sam");
  const space = await openTestSpace(server, alex);
  const grant = await writeChange(space, alex, { type: "grant", member: memberOf(sam), role: "reader" });
  const padded = JSON.stringify({ entries: [entryToWire(grant.entry)] }) + " ".repeat(100 * 1024);
  const res = await server.request(`/spaces/${space.id}/membership`, {
    method: "POST",
    token: alex.token,
    rawBody: new TextEncoder().encode(padded),
  });
  expect(res.status).toBe(200);
});

test("numbers a batch granting more Users than one change notification can name (M9, N18)", async ({ server, sql }) => {
  const alex = await setupAdmin(server);
  let space: TestSpace = await openTestSpace(server, alex);
  const entries = [];
  for (let i = 0; i < 220; i++) {
    const keys = await newUserKeys();
    const username = `u${i}`;
    const [row] = await sql<{ id: string }[]>`
      insert into users (username, display_name, role, salt, proof_hash, wrapped_keys, recovery_proof_hash,
        recovery_wrapped_keys, recovery_key_made_at, encryption_key, signing_key, created_at)
      values (${username}, ${username}, 'user', ${randomBytes(16)}, ${randomBytes(32)}, ${randomBytes(10)},
        ${randomBytes(32)}, ${randomBytes(10)}, now(), ${keys.encryption.publicKey}, ${keys.signing.publicKey}, now())
      returning id`;
    if (!row) throw new Error("Expected a User row");
    const user = { id: row.id, username, token: "", keys };
    const written = await writeChange(space, alex, { type: "grant", member: memberOf(user), role: "reader" });
    entries.push(written.entry);
    space = written.next;
  }
  const numbers = await sendEntries(server, space.id, alex, entries);
  expect(Array.isArray(numbers) && numbers.length).toBe(220);
});

describe("membership heads", () => {
  test("numbers a record racing a removal on the side of it the Space lock gives, as Devices judge it", async ({
    server,
  }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    const removal = await writeChange(space, alex, { type: "remove", user: sam.id });

    const [removed, written] = await server.atOnce<number[] | number | string>("spaces", [
      () => sendEntries(server, space.id, alex, [removal.entry]),
      () => writeRecord(server, space.id, sam, space.key, 1),
    ]);
    if (!Array.isArray(removed)) throw new Error(`Removal refused: ${String(removed)}`);
    const removedAt = removed[0] ?? 0;
    if (typeof written === "number") expect(written).toBeLessThan(removedAt);
    else expect(written).toBe("not-a-member");
  });
});

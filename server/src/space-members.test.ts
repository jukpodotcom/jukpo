import { randomBytes, randomUUID } from "node:crypto";
import { newUserKeys, parseRefusal, type RefusalCode } from "@jukpo/core";
import { entryToWire, writeOpenEntry, type UnverifiedMembershipEntry } from "@jukpo/core/membership";
import { nameDocument, recordToWire, sealRecord, treeDocument } from "@jukpo/core/record";
import { describe, expect } from "vitest";
import { test } from "./test-app";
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
} from "./test-members";

/** A 204's status, or the refusal code of any other answer. */
async function answerOf(res: Response): Promise<204 | RefusalCode | undefined> {
  return res.status === 204 ? 204 : parseRefusal(await res.json())?.error;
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
  test("passes a shared Space to the successor the log names, who then takes it over (A8, M17)", async ({ server }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    const kim = await joinUser(server, admin, "kim");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(kim), role: "reader" });
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    expect(space.membership.successor).toBe(sam.id);

    const early = await writeChange(space, sam, { type: "take-over" });
    expect(await sendEntries(server, space.id, sam, [early.entry])).toBe("not-owner");
    expect((await post(server, `/users/${alex.username}/delete`, admin)).status).toBe(200);
    expect(await sendEntries(server, space.id, kim, [early.entry])).toBe("not-owner");
    const posing = await writeChange({ ...space, membership: { ...space.membership, successor: kim.id } }, kim, {
      type: "take-over",
    });
    expect(await sendEntries(server, space.id, kim, [posing.entry])).toBe("not-owner");
    space = await change(server, space, sam, { type: "take-over" });
    expect(space.membership.owner.id).toBe(sam.id);
    expect(await writeRecord(server, space.id, sam, space.key, 2)).toBeTypeOf("number");
    expect(space.membership.members.map((member) => member.id)).toEqual([kim.id]);
    expect((await spacesOf(server, kim)).spaces[0]?.members).toEqual([kim.id, sam.id].sort());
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

  test("leaves a Space read-only when the successor already left, deleting it once all leave (M23, M21, D4)", async ({
    server,
    sql,
  }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    const kim = await joinUser(server, admin, "kim");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    space = await change(server, space, alex, { type: "grant", member: memberOf(kim), role: "editor" });
    expect((await post(server, `/spaces/${space.id}/leave`, sam)).status).toBe(204);

    expect((await post(server, `/users/${alex.username}/delete`, admin)).status).toBe(200);
    const listed = await spacesOf(server, kim);
    expect(listed.spaces).toEqual([
      { id: space.id, latest: listed.spaces[0]?.latest, members: [kim.id], ownerGone: true },
    ]);
    expect(await writeRecord(server, space.id, kim, space.key, 1)).toBe("read-only");
    const takeOver = await writeChange(space, sam, { type: "take-over" });
    expect(await sendEntries(server, space.id, sam, [takeOver.entry])).toBe("not-a-member");

    const personal = randomUUID();
    const { entry, key } = await writeOpenEntry(personal, kim);
    const records = [];
    for (const document of [nameDocument, treeDocument]) {
      const header = { space: personal, kind: "change" as const, document, id: randomUUID(), key: 1 };
      const sealed = await sealRecord({ ...header, author: kim.id, read: 0 }, Uint8Array.of(1), key, kim.keys.signing);
      records.push(recordToWire(sealed));
    }
    const kept = await post(server, "/personal", kim, { space: personal, entry: entryToWire(entry), records });
    expect(kept.json).toEqual({ space: personal });

    expect((await post(server, `/spaces/${personal}/leave`, kim)).refusal).toBe("bad-request");
    expect((await post(server, `/spaces/${space.id}/leave`, kim)).status).toBe(204);
    const [left] = await sql<{ head: string | null }[]>`select head from spaces where id = ${space.id}`;
    expect(left?.head).toBeNull();
    expect(await sql`select from records where space_id = ${space.id}`).toHaveLength(0);
  });

  test("deletes a Space nobody else is in, which only its restored last Member can put back (D4, A11, A13)", async ({
    server,
  }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    const space = await openTestSpace(server, alex);
    expect(await writeRecord(server, space.id, alex, space.key, 1)).toBe(2);

    expect((await post(server, `/users/${alex.username}/delete`, admin)).status).toBe(200);
    expect((await spacesOf(server, alex)).lost).toEqual([{ id: space.id, reason: "deleted-with-user" }]);
    const put = async (by: typeof alex, entry: UnverifiedMembershipEntry) => {
      const body = { entry: entryToWire(entry) };
      return answerOf(await server.request(`/spaces/${space.id}`, { method: "PUT", token: by.token, body }));
    };
    expect(await put(sam, (await writeOpenEntry(space.id, sam)).entry)).toBe("not-a-member");
    expect((await post(server, `/users/${alex.username}/restore`, admin)).status).toBe(200);
    const [laptop, phone] = [await writeOpenEntry(space.id, alex), await writeOpenEntry(space.id, alex)];
    expect(await put(alex, laptop.entry)).toBe(204);
    expect(await put(alex, laptop.entry)).toBe(204);
    expect(await put(alex, phone.entry)).toBe("outdated");
    const listed = await spacesOf(server, alex);
    expect(listed.spaces.map(({ id, latest }) => ({ id, latest }))).toEqual([{ id: space.id, latest: 3 }]);
    expect(listed.lost).toEqual([]);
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

  test("passes a Space handed to a User being deleted to its successor (A8, M16, M17)", async ({ server, connect }) => {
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

    expect(handOver.next.membership.successor).toBe(kim.id);
    const after = await change(server, handOver.next, kim, { type: "take-over" });
    expect(after.membership.owner.id).toBe(kim.id);
  });

  test("numbers a successor's take-over together with the Owner entries batched after it (M9, M17)", async ({
    server,
  }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const sam = await joinUser(server, admin, "sam");
    const kim = await joinUser(server, admin, "kim");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    space = await change(server, space, alex, { type: "grant", member: memberOf(kim), role: "reader" });
    expect((await post(server, `/spaces/${space.id}/leave`, kim)).status).toBe(204);
    expect((await post(server, `/users/${alex.username}/delete`, admin)).status).toBe(200);

    const takeOver = await writeChange(space, sam, { type: "take-over" });
    const remove = await writeChange(takeOver.next, sam, { type: "remove", user: kim.id });
    expect(await sendEntries(server, space.id, sam, [takeOver.entry, remove.entry])).toEqual([4, 5]);
  });

  test("keeps a Reader successor a Reader until their take-over, and lets them leave instead (M17, M15, D1)", async ({
    server,
  }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const kim = await joinUser(server, admin, "kim");
    const bob = await joinUser(server, admin, "bob");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(kim), role: "reader" });
    space = await change(server, space, alex, { type: "grant", member: memberOf(bob), role: "reader" });
    expect((await post(server, `/users/${alex.username}/delete`, admin)).status).toBe(200);

    expect(await writeRecord(server, space.id, kim, space.key, 1)).toBe("read-only");
    const deleted = await server.request(`/spaces/${space.id}`, { method: "DELETE", token: kim.token });
    expect(await answerOf(deleted)).toBe("not-owner");
    expect((await post(server, `/spaces/${space.id}/leave`, kim)).status).toBe(204);
    expect((await spacesOf(server, bob)).spaces[0]?.ownerGone).toBe(true);
  });

  test("deletes a Space with the last User the Server lets in, whatever their role (D4)", async ({ server }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const kim = await joinUser(server, admin, "kim");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(kim), role: "editor" });
    expect((await post(server, `/spaces/${space.id}/leave`, kim)).status).toBe(204);
    space = await change(server, space, alex, { type: "remove", user: kim.id });
    space = await change(server, space, alex, { type: "grant", member: memberOf(kim), role: "reader" });
    const sam = await joinUser(server, admin, "sam");
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "reader" });
    expect((await post(server, `/spaces/${space.id}/leave`, kim)).status).toBe(204);
    expect((await post(server, `/users/${alex.username}/delete`, admin)).status).toBe(200);
    expect((await spacesOf(server, sam)).spaces[0]?.ownerGone).toBe(true);

    expect((await post(server, `/users/${sam.username}/delete`, admin)).status).toBe(200);
    expect((await spacesOf(server, sam)).lost).toEqual([{ id: space.id, reason: "deleted-with-user" }]);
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

  test("refuses a record sealed under a put-back Space's old key as old-key (A13, N12)", async ({ server }) => {
    const admin = await setupAdmin(server, "root");
    const alex = await joinUser(server, admin, "alex");
    const space = await openTestSpace(server, alex);
    expect(await writeRecord(server, space.id, alex, space.key, 1)).toBe(2);
    expect((await post(server, `/users/${alex.username}/delete`, admin)).status).toBe(200);
    expect((await post(server, `/users/${alex.username}/restore`, admin)).status).toBe(200);
    const { entry } = await writeOpenEntry(space.id, alex);
    const body = { entry: entryToWire(entry) };
    expect((await server.request(`/spaces/${space.id}`, { method: "PUT", token: alex.token, body })).status).toBe(204);

    expect(await writeRecord(server, space.id, alex, space.key, 1, 2)).toBe("old-key");
    expect(await writeRecord(server, space.id, alex, space.key, 1, 3)).toBe(4);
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

  test("replays the log of a Space kept before stored heads once, on its next change", async ({ server, sql }) => {
    const alex = await setupAdmin(server);
    const sam = await joinUser(server, alex, "sam");
    let space = await openTestSpace(server, alex);
    space = await change(server, space, alex, { type: "grant", member: memberOf(sam), role: "editor" });
    await sql`update membership set hash = null where space_id = ${space.id}`;
    await sql`delete from log_members where space_id = ${space.id}`;
    await sql`update spaces set head = null, successor = null where id = ${space.id}`;

    expect((await change(server, space, alex, { type: "role", user: sam.id, role: "reader" })).number).toBe(3);
    const [held] = await sql<{ n: number }[]>`select count(*)::int as n from membership where hash is null`;
    expect(held?.n).toBe(0);
  });
});

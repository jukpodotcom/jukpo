import { randomBytes, randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  encodeBase64,
  newUserKeys,
  parseCreatedInviteAnswer,
  parseEraseAnswer,
  parsePersonalAnswer,
  parseRecordsAnswer,
  parseRefusal,
  parseSessionAnswer,
  parseSpacesAnswer,
  type NewUserBody,
  type PageAnswer,
  type SpaceKey,
  type UserKeys,
} from "@jukpo/core";
import { ATTACHMENT_HEADERS, sealAttachment } from "@jukpo/core/attachment";
import { maxCommentRecordBytes } from "@jukpo/core/comments";
import {
  applyEntry,
  entryToWire,
  openKeys,
  parseNumberedEntry,
  writeEntry,
  writeOpenEntry,
} from "@jukpo/core/membership";
import {
  nameDocument,
  openRecord,
  parsePageItem,
  recordToWire,
  sealRecord,
  treeDocument,
  type RecordHeader,
  type WireRecord,
} from "@jukpo/core/record";
import { maxVersionRecordBytes } from "@jukpo/core/versions";
import { describe, expect } from "vitest";
import { test, type TestServer } from "./test-app";

type TestUser = {
  id: string;
  username: string;
  token: string;
  keys: UserKeys;
};

function userBodyWithKeys(username: string, keys: UserKeys, displayName = ""): NewUserBody {
  return {
    username,
    displayName,
    salt: encodeBase64(randomBytes(16)),
    proof: encodeBase64(randomBytes(32)),
    wrappedKeys: encodeBase64(randomBytes(105)),
    recoveryProof: encodeBase64(randomBytes(32)),
    recoveryWrappedKeys: encodeBase64(randomBytes(105)),
    encryptionKey: encodeBase64(keys.encryption.publicKey),
    signingKey: encodeBase64(keys.signing.publicKey),
  };
}

async function setupUser(server: TestServer, username = "alex"): Promise<TestUser> {
  const keys = await newUserKeys();
  const code = (await server.setupCode()) ?? "";
  const res = await server.request("/setup", {
    method: "POST",
    body: { setupCode: code, serverName: "The House", ...userBodyWithKeys(username, keys, "Alex") },
  });
  expect(res.status).toBe(200);
  const session = parseSessionAnswer(await res.json());
  if (!session) throw new Error("Expected setup session");
  return { id: session.userId, username, token: session.token, keys };
}

async function joinUser(server: TestServer, admin: TestUser, username: string): Promise<TestUser> {
  const inviteRes = await server.request("/invites", { method: "POST", token: admin.token });
  expect(inviteRes.status).toBe(200);
  const invite = parseCreatedInviteAnswer(await inviteRes.json());
  if (!invite) throw new Error("Expected invite");
  const keys = await newUserKeys();
  const joinRes = await server.request("/join", {
    method: "POST",
    body: { token: invite.token, ...userBodyWithKeys(username, keys) },
  });
  expect(joinRes.status).toBe(200);
  const session = parseSessionAnswer(await joinRes.json());
  if (!session) throw new Error("Expected join session");
  return { id: session.userId, username, token: session.token, keys };
}

async function createSpace(server: TestServer, owner: TestUser): Promise<{ space: string; key: SpaceKey }> {
  const space = randomUUID();
  const { entry, key } = await writeOpenEntry(space, owner);
  const res = await server.request(`/spaces/${space}`, {
    method: "PUT",
    token: owner.token,
    body: { entry: entryToWire(entry) },
  });
  expect(res.status).toBe(204);
  return { space, key };
}

async function makeRecord(
  user: TestUser,
  space: string,
  key: SpaceKey,
  options: {
    kind?: "change" | "checkpoint" | "comment" | "version";
    document?: string;
    saved?: number;
    thread?: string;
    erases?: "thread" | string;
    id?: string;
    key?: number;
    author?: string;
    read?: number;
    payload?: Uint8Array;
  } = {},
): Promise<WireRecord> {
  const kind = options.kind ?? "change";
  const base = {
    space,
    document: options.document ?? randomUUID(),
    id: options.id ?? randomUUID(),
    key: options.key ?? 1,
    author: options.author ?? user.id,
    read: options.read ?? 0,
  };
  const header: RecordHeader =
    kind === "comment"
      ? {
          ...base,
          kind,
          thread: options.thread ?? base.id,
          ...(options.erases === undefined ? {} : { erases: options.erases }),
        }
      : kind === "version"
        ? { ...base, kind, saved: options.saved ?? 0 }
        : { ...base, kind };
  const sealed = await sealRecord(header, options.payload ?? new Uint8Array([1, 2, 3]), key, user.keys.signing);
  return recordToWire(sealed);
}

/** Posts `records` as `user`, answering the status and the refusal or numbers. */
async function postRecords(server: TestServer, user: TestUser, space: string, records: WireRecord[]) {
  const res = await server.request(`/spaces/${space}/records`, {
    method: "POST",
    token: user.token,
    body: { records },
  });
  const json: unknown = await res.json();
  return { status: res.status, error: parseRefusal(json)?.error, numbers: parseRecordsAnswer(json)?.numbers };
}

async function kindsOf(server: TestServer, user: TestUser, space: string, document: string): Promise<string[]> {
  const page: PageAnswer = await (
    await server.request(`/spaces/${space}/records?after=0`, { token: user.token })
  ).json();
  return page.items.flatMap((item) => {
    const parsed = parsePageItem(item);
    return parsed?.type === "record" && parsed.record.document === document ? [parsed.record.kind] : [];
  });
}

describe("spaces and listing", () => {
  test("creates, lists, and enforces idempotency and auth boundaries (M1 to M4, A9, A10)", async ({ server, sql }) => {
    const alex = await setupUser(server, "alex");
    const sam = await joinUser(server, alex, "sam");

    // Empty list before creating any Space.
    const emptyRes = await server.request("/spaces", { token: alex.token });
    expect(emptyRes.status).toBe(200);
    const empty = parseSpacesAnswer(await emptyRes.json());
    expect(empty?.serverName).toBe("The House");
    expect(empty?.spaces).toEqual([]);
    expect(empty?.deletedUntil).toBeNull();

    // Create a Space and verify idempotent retry (PUT /spaces/:id).
    const space = randomUUID();
    const { entry } = await writeOpenEntry(space, alex);
    const first = await server.request(`/spaces/${space}`, {
      method: "PUT",
      token: alex.token,
      body: { entry: entryToWire(entry) },
    });
    expect(first.status).toBe(204);

    const retry = await server.request(`/spaces/${space}`, {
      method: "PUT",
      token: alex.token,
      body: { entry: entryToWire(entry) },
    });
    expect(retry.status).toBe(204);

    // Listed with latest = 1 and members = [alex.id].
    const listedRes = await server.request("/spaces", { token: alex.token });
    expect(listedRes.status).toBe(200);
    const listed = parseSpacesAnswer(await listedRes.json());
    expect(listed?.spaces).toEqual([{ id: space, latest: 1, members: [alex.id] }]);
    expect(listed?.history).toBe(empty?.history);

    // Another User cannot claim an existing Space ID or see it in GET /spaces.
    const samEntry = await writeOpenEntry(space, sam);
    const steal = await server.request(`/spaces/${space}`, {
      method: "PUT",
      token: sam.token,
      body: { entry: entryToWire(samEntry.entry) },
    });
    expect(steal.status).toBe(403);
    expect(parseRefusal(await steal.json())?.error).toBe("not-a-member");

    const samSpaces = parseSpacesAnswer(await (await server.request("/spaces", { token: sam.token })).json());
    expect(samSpaces?.spaces).toEqual([]);

    // Rejects mismatched Space ID, wrong owner, tampered signature, and invalid UUID.
    const otherSpace = randomUUID();
    const wrongSpace = await server.request(`/spaces/${otherSpace}`, {
      method: "PUT",
      token: alex.token,
      body: { entry: entryToWire(entry) },
    });
    expect(wrongSpace.status).toBe(400);

    const wrongOwner = await server.request(`/spaces/${otherSpace}`, {
      method: "PUT",
      token: sam.token,
      body: { entry: entryToWire((await writeOpenEntry(otherSpace, alex)).entry) },
    });
    expect(wrongOwner.status).toBe(400);

    // M3: mismatched keys or wrong username in opening entry are refused.
    const wrongKeysEntry = await writeOpenEntry(otherSpace, {
      id: alex.id,
      username: alex.username,
      keys: await newUserKeys(),
    });
    expect(
      (
        await server.request(`/spaces/${otherSpace}`, {
          method: "PUT",
          token: alex.token,
          body: { entry: entryToWire(wrongKeysEntry.entry) },
        })
      ).status,
    ).toBe(400);

    const wrongUsernameEntry = await writeOpenEntry(otherSpace, {
      id: alex.id,
      username: "othername",
      keys: alex.keys,
    });
    expect(
      (
        await server.request(`/spaces/${otherSpace}`, {
          method: "PUT",
          token: alex.token,
          body: { entry: entryToWire(wrongUsernameEntry.entry) },
        })
      ).status,
    ).toBe(400);

    const badSigEntry = entryToWire((await writeOpenEntry(otherSpace, alex)).entry);
    const tamperedSig = await server.request(`/spaces/${otherSpace}`, {
      method: "PUT",
      token: alex.token,
      body: { entry: { ...badSigEntry, signature: encodeBase64(randomBytes(64)) } },
    });
    expect(tamperedSig.status).toBe(400);

    // Only an opening entry can create a Space; a later change signed by its would-be Owner is refused.
    const opening = await writeOpenEntry(otherSpace, alex);
    const alexKeys = { signing: alex.keys.signing.publicKey, encryption: alex.keys.encryption.publicKey };
    const opened = await applyEntry(otherSpace, undefined, opening.entry, (id) =>
      id === alex.id ? alexKeys : undefined,
    );
    if (!opened.ok) throw new Error(opened.reason);
    const rekey = await writeEntry(opened.membership, { type: "rekey" }, alex.keys, opening.key);
    const laterChange = await server.request(`/spaces/${otherSpace}`, {
      method: "PUT",
      token: alex.token,
      body: { entry: entryToWire(rekey.entry) },
    });
    expect(laterChange.status).toBe(400);
    expect(parseRefusal(await laterChange.json())?.error).toBe("bad-request");
    expect((await sql`select 1 from spaces where id = ${otherSpace}`).length).toBe(0);

    expect((await server.request("/spaces/not-a-uuid", { method: "PUT", token: alex.token, body: {} })).status).toBe(
      400,
    );
    expect((await server.request("/spaces")).status).toBe(401);

    // Deleted User still gets GET /spaces with deletedUntil (A10), but cannot create Spaces (A9).
    await sql`update users set deleted_at = ${server.now()} where id = ${sam.id}`;
    const deletedList = await server.request("/spaces", { token: sam.token });
    expect(deletedList.status).toBe(200);
    expect(parseSpacesAnswer(await deletedList.json())?.deletedUntil).not.toBeNull();

    const deletedCreate = await server.request(`/spaces/${otherSpace}`, {
      method: "PUT",
      token: sam.token,
      body: { entry: entryToWire((await writeOpenEntry(otherSpace, sam)).entry) },
    });
    expect(deletedCreate.status).toBe(403);
    expect(parseRefusal(await deletedCreate.json())?.error).toBe("deleted");
  });
});

describe("personal space convergence (M20, M21)", () => {
  test("creates Personal Space when none is writable, returns existing writable Space otherwise", async ({
    server,
    sql,
  }) => {
    const alex = await setupUser(server, "alex");
    const sam = await joinUser(server, alex, "sam");

    // A User who is only a Reader in another Space still gets a Personal Space.
    const shared = await createSpace(server, alex);
    await sql`insert into members (space_id, user_id, role) values (${shared.space}, ${sam.id}, 'reader')`;
    server.wait(1_000);

    const personalId = randomUUID();
    const { entry, key } = await writeOpenEntry(personalId, sam);
    const nameRec = await makeRecord(sam, personalId, key, { document: nameDocument, read: 0 });
    const treeRec = await makeRecord(sam, personalId, key, { document: treeDocument, read: 0 });

    // Missing nameDocument is refused.
    const noName = await server.request("/personal", {
      method: "POST",
      token: sam.token,
      body: { space: personalId, entry: entryToWire(entry), records: [treeRec] },
    });
    expect(noName.status).toBe(400);

    // Valid POST /personal creates the Space and numbers its initial records.
    const created = await server.request("/personal", {
      method: "POST",
      token: sam.token,
      body: { space: personalId, entry: entryToWire(entry), records: [nameRec, treeRec] },
    });
    expect(created.status).toBe(200);
    expect(parsePersonalAnswer(await created.json())).toEqual({ space: personalId });

    // Second POST /personal with a different Space ID discards it and returns the existing writable Space.
    const secondId = randomUUID();
    const second = await writeOpenEntry(secondId, sam);
    const secondName = await makeRecord(sam, secondId, second.key, { document: nameDocument, read: 0 });
    const reused = await server.request("/personal", {
      method: "POST",
      token: sam.token,
      body: { space: secondId, entry: entryToWire(second.entry), records: [secondName] },
    });
    expect(reused.status).toBe(200);
    expect(parsePersonalAnswer(await reused.json())).toEqual({ space: personalId });

    const [discarded] = await sql`select id from spaces where id = ${secondId}`;
    expect(discarded).toBeUndefined();

    // M21: an Editor role in an older Space counts as writable and wins over newer writable Spaces.
    await sql`update members set role = 'editor' where space_id = ${shared.space} and user_id = ${sam.id}`;
    const thirdId = randomUUID();
    const third = await writeOpenEntry(thirdId, sam);
    const thirdName = await makeRecord(sam, thirdId, third.key, { document: nameDocument, read: 0 });
    const oldestWritable = await server.request("/personal", {
      method: "POST",
      token: sam.token,
      body: { space: thirdId, entry: entryToWire(third.entry), records: [thirdName] },
    });
    expect(oldestWritable.status).toBe(200);
    expect(parsePersonalAnswer(await oldestWritable.json())).toEqual({ space: shared.space });
  });

  test("converges concurrent POST /personal requests onto one Space (atOnce)", async ({ server, sql }) => {
    const alex = await setupUser(server, "alex");

    const buildPersonalBody = async () => {
      const space = randomUUID();
      const { entry, key } = await writeOpenEntry(space, alex);
      const nameRec = await makeRecord(alex, space, key, { document: nameDocument, read: 0 });
      return { space, entry: entryToWire(entry), records: [nameRec] };
    };
    const [bodyA, bodyB] = await Promise.all([buildPersonalBody(), buildPersonalBody()]);

    const [resA, resB] = await server.atOnce("users", [
      () => server.request("/personal", { method: "POST", token: alex.token, body: bodyA }),
      () => server.request("/personal", { method: "POST", token: alex.token, body: bodyB }),
    ]);

    expect(resA?.status).toBe(200);
    expect(resB?.status).toBe(200);
    const answerA = parsePersonalAnswer(await resA?.json());
    const answerB = parsePersonalAnswer(await resB?.json());
    expect(answerA?.space).toBeDefined();
    expect(answerA?.space).toBe(answerB?.space);

    const rows = await sql`select id from spaces`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(answerA?.space);
  });
});

describe("gapless record log, verification, roles, and pagination (N1 to N16)", () => {
  test("numbers records gaplessly, verifies end-to-end with core, and enforces idempotency and guards", async ({
    server,
    sql,
  }) => {
    const alex = await setupUser(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const { space, key } = await createSpace(server, alex);

    const noteId = randomUUID();
    const r1 = await makeRecord(alex, space, key, {
      document: noteId,
      read: 1,
      payload: new Uint8Array([10, 20, 30]),
    });
    const r2 = await makeRecord(alex, space, key, {
      document: noteId,
      read: 1,
      payload: new Uint8Array([40, 50, 60]),
    });

    const postRes = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: alex.token,
      body: { records: [r1, r2] },
    });
    expect(postRes.status).toBe(200);
    expect(parseRecordsAnswer(await postRes.json())).toEqual({ numbers: [2, 3], checkpoints: [] });

    // N16: resending an already-numbered ID returns its original number (also within the same batch).
    const r3 = await makeRecord(alex, space, key, { document: noteId, read: 3 });
    const retryRes = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: alex.token,
      body: { records: [r1, r3, r3] },
    });
    expect(retryRes.status).toBe(200);
    expect(parseRecordsAnswer(await retryRes.json())).toEqual({ numbers: [2, 4, 4], checkpoints: [] });

    // Reusing an ID in another Space or with a different kind is refused.
    const other = await createSpace(server, alex);
    const crossSpace = await makeRecord(alex, other.space, other.key, { id: r1.id, read: 1 });
    expect(
      (
        await server.request(`/spaces/${other.space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [crossSpace] },
        })
      ).status,
    ).toBe(400);

    const wrongKind = await makeRecord(alex, space, key, { id: r1.id, kind: "checkpoint", document: noteId, read: 1 });
    expect(
      (
        await server.request(`/spaces/${space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [wrongKind] },
        })
      ).status,
    ).toBe(400);

    // E12: read >= number is refused.
    const futureRead = await makeRecord(alex, space, key, { document: noteId, read: 10 });
    expect(
      (
        await server.request(`/spaces/${space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [futureRead] },
        })
      ).status,
    ).toBe(400);

    // N12: key mismatch returns 409 old-key, while retrying an already-numbered record still succeeds (N16).
    await sql`update spaces set key = 2 where id = ${space}`;
    const staleKey = await makeRecord(alex, space, key, { document: noteId, key: 1, read: 4 });
    const oldKeyRes = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: alex.token,
      body: { records: [staleKey] },
    });
    expect(oldKeyRes.status).toBe(409);
    expect(parseRefusal(await oldKeyRes.json())?.error).toBe("old-key");

    const retryOldKey = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: alex.token,
      body: { records: [r2] },
    });
    expect(retryOldKey.status).toBe(200);
    expect(parseRecordsAnswer(await retryOldKey.json())).toEqual({ numbers: [3], checkpoints: [] });
    await sql`update spaces set key = 1 where id = ${space}`;

    // N5: Reader can read but not write; non-member can neither read nor write; Editor can write.
    expect((await server.request(`/spaces/${space}/records?after=0`, { token: sam.token })).status).toBe(403);
    const nonMemberWrite = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: sam.token,
      body: { records: [await makeRecord(sam, space, key, { document: noteId, read: 4 })] },
    });
    expect(nonMemberWrite.status).toBe(403);
    expect(parseRefusal(await nonMemberWrite.json())?.error).toBe("not-a-member");
    await sql`insert into members (space_id, user_id, role) values (${space}, ${sam.id}, 'reader')`;
    expect((await server.request(`/spaces/${space}/records?after=0`, { token: sam.token })).status).toBe(200);
    const readerWrite = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: sam.token,
      body: { records: [await makeRecord(sam, space, key, { document: noteId, read: 4 })] },
    });
    expect(readerWrite.status).toBe(403);
    expect(parseRefusal(await readerWrite.json())?.error).toBe("read-only");

    await sql`update members set role = 'editor' where space_id = ${space} and user_id = ${sam.id}`;
    const editorWrite = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: sam.token,
      body: { records: [await makeRecord(sam, space, key, { document: noteId, read: 4 })] },
    });
    expect(editorWrite.status).toBe(200);
    expect(parseRecordsAnswer(await editorWrite.json())).toEqual({ numbers: [5], checkpoints: [] });

    // GET /spaces/:id/records?after=0 returns verifiable membership entry + decryptable PageItems.
    const pageRes = await server.request(`/spaces/${space}/records?after=0`, { token: alex.token });
    expect(pageRes.status).toBe(200);
    const page: PageAnswer = await pageRes.json();
    expect(page.latest).toBe(5);
    expect(page.entries).toHaveLength(1);
    expect(page.items).toHaveLength(4);

    const parsedEntry = await parseNumberedEntry(page.entries[0]);
    if (!parsedEntry) throw new Error("Expected valid membership entry");
    const applied = await applyEntry(space, undefined, parsedEntry, (id) =>
      id === alex.id ? { signing: alex.keys.signing.publicKey, encryption: alex.keys.encryption.publicKey } : undefined,
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const keys = await openKeys(space, [applied], alex);
    const firstItem = parsePageItem(page.items[0]);
    expect(firstItem?.type).toBe("record");
    if (firstItem?.type !== "record") return;
    const opened = await openRecord(firstItem.record, {
      space,
      key: (n) => keys.get(n),
      member: (author) => (author === alex.id ? { signing: alex.keys.signing.publicKey, role: "owner" } : undefined),
    });
    expect(opened).toEqual({ ok: true, content: new Uint8Array([10, 20, 30]), role: "owner" });

    // Invalid `after` query parameters are refused.
    expect((await server.request(`/spaces/${space}/records`, { token: alex.token })).status).toBe(400);
    expect((await server.request(`/spaces/${space}/records?after=-1`, { token: alex.token })).status).toBe(400);
    expect((await server.request(`/spaces/${space}/records?after=abc`, { token: alex.token })).status).toBe(400);
  });

  test("assigns gapless numbers under concurrent writes (N15, atOnce)", async ({ server }) => {
    const alex = await setupUser(server, "alex");
    const { space, key } = await createSpace(server, alex);
    const noteId = randomUUID();

    const batches = await Promise.all(
      Array.from({ length: 4 }, async () => [
        await makeRecord(alex, space, key, { document: noteId, read: 1 }),
        await makeRecord(alex, space, key, { document: noteId, read: 1 }),
      ]),
    );

    const responses = await server.atOnce(
      "spaces",
      batches.map(
        (records) => () =>
          server.request(`/spaces/${space}/records`, { method: "POST", token: alex.token, body: { records } }),
      ),
    );

    const allNumbers: number[] = [];
    for (const res of responses) {
      expect(res.status).toBe(200);
      const answer = parseRecordsAnswer(await res.json());
      expect(answer?.numbers).toHaveLength(2);
      allNumbers.push(...(answer?.numbers ?? []));
    }
    expect([...allNumbers].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);

    const page: PageAnswer = await (
      await server.request(`/spaces/${space}/records?after=0`, { token: alex.token })
    ).json();
    expect(page.latest).toBe(9);
    expect(page.items).toHaveLength(8);
  });

  test("paginates by record count (500) and byte cap (4 MB) while allowing single >4 MB records", async ({
    server,
  }) => {
    const alex = await setupUser(server, "alex");
    const { space, key } = await createSpace(server, alex);
    const noteId = randomUUID();

    // 505 small records -> 2 pages (500 + 5).
    const smallBatch = await Promise.all(
      Array.from({ length: 505 }, () => makeRecord(alex, space, key, { document: noteId, read: 1 })),
    );
    const postSmall = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: alex.token,
      body: { records: smallBatch },
    });
    expect(postSmall.status).toBe(200);

    const page1: PageAnswer = await (
      await server.request(`/spaces/${space}/records?after=0`, { token: alex.token })
    ).json();
    expect(page1.items).toHaveLength(500);
    expect(page1.latest).toBe(506);
    const lastOnPage1 = parsePageItem(page1.items[499]);
    const cursor1 = lastOnPage1?.type === "record" ? lastOnPage1.record.number : 0;
    expect(cursor1).toBe(501);

    const page2: PageAnswer = await (
      await server.request(`/spaces/${space}/records?after=${cursor1}`, { token: alex.token })
    ).json();
    expect(page2.items).toHaveLength(5);
    expect(page2.entries).toHaveLength(0);

    // Two 2.5 MB records + one 4.5 MB record -> each big record pages cleanly within the 4 MB budget.
    const big1 = await makeRecord(alex, space, key, {
      document: noteId,
      read: 506,
      payload: new Uint8Array(2_500_000),
    });
    const big2 = await makeRecord(alex, space, key, {
      document: noteId,
      read: 506,
      payload: new Uint8Array(2_500_000),
    });
    const huge = await makeRecord(alex, space, key, {
      document: noteId,
      read: 506,
      payload: new Uint8Array(4_500_000),
    });
    const postBig = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: alex.token,
      body: { records: [big1, big2] },
    });
    expect(postBig.status).toBe(200);
    const postHuge = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: alex.token,
      body: { records: [huge] },
    });
    expect(postHuge.status).toBe(200);

    // Each 2.5 MB record fits on its own page without exceeding the 4 MB cap,
    // and the 4.5 MB record still makes progress.
    const bigPage1: PageAnswer = await (
      await server.request(`/spaces/${space}/records?after=506`, { token: alex.token })
    ).json();
    expect(bigPage1.items).toHaveLength(1);
    const bigPage2: PageAnswer = await (
      await server.request(`/spaces/${space}/records?after=507`, { token: alex.token })
    ).json();
    expect(bigPage2.items).toHaveLength(1);
    const bigPage3: PageAnswer = await (
      await server.request(`/spaces/${space}/records?after=508`, { token: alex.token })
    ).json();
    expect(bigPage3.items).toHaveLength(1);
  });
});

describe("checkpoints and wantedCheckpoints (N17)", () => {
  test("requests checkpoints above 16 KB or prior checkpoint size, and prunes only covered records", async ({
    server,
  }) => {
    const alex = await setupUser(server, "alex");
    const { space, key } = await createSpace(server, alex);
    const noteA = randomUUID();
    const noteB = randomUUID();

    // Small change on noteB (must survive noteA's checkpoint).
    const b1 = await makeRecord(alex, space, key, { document: noteB, read: 1, payload: new Uint8Array(100) });
    const resB = parseRecordsAnswer(
      await (
        await server.request(`/spaces/${space}/records`, { method: "POST", token: alex.token, body: { records: [b1] } })
      ).json(),
    );
    expect(resB).toEqual({ numbers: [2], checkpoints: [] });

    // Push 10 KB on noteA -> ~13.7 KB wire weight, still below 16 KB floor -> no checkpoint wanted.
    const a1 = await makeRecord(alex, space, key, { document: noteA, read: 2, payload: new Uint8Array(10_000) });
    const resA1 = parseRecordsAnswer(
      await (
        await server.request(`/spaces/${space}/records`, { method: "POST", token: alex.token, body: { records: [a1] } })
      ).json(),
    );
    expect(resA1).toEqual({ numbers: [3], checkpoints: [] });

    // Push another 4 KB on noteA -> ~19.4 KB > 16 KB -> noteA is requested in wantedCheckpoints.
    const a2 = await makeRecord(alex, space, key, { document: noteA, read: 3, payload: new Uint8Array(4_000) });
    const resA2 = parseRecordsAnswer(
      await (
        await server.request(`/spaces/${space}/records`, { method: "POST", token: alex.token, body: { records: [a2] } })
      ).json(),
    );
    expect(resA2).toEqual({ numbers: [4], checkpoints: [noteA] });

    // Another change arrives concurrently (number 5) AFTER the checkpoint's read = 4.
    const a3 = await makeRecord(alex, space, key, { document: noteA, read: 4, payload: new Uint8Array(1_000) });
    await server.request(`/spaces/${space}/records`, { method: "POST", token: alex.token, body: { records: [a3] } });

    // Send a 20 KB checkpoint for noteA covering read = 4 (number 6).
    const cp1 = await makeRecord(alex, space, key, {
      kind: "checkpoint",
      document: noteA,
      read: 4,
      payload: new Uint8Array(20_000),
    });
    const resCp1 = parseRecordsAnswer(
      await (
        await server.request(`/spaces/${space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [cp1] },
        })
      ).json(),
    );
    expect(resCp1).toEqual({ numbers: [6], checkpoints: [] });

    // Verify pruning: #3 (a1) and #4 (a2) are gone; #1 (open), #2 (noteB), #5 (a3 > read), and #6 (cp1) remain.
    const afterCp: PageAnswer = await (
      await server.request(`/spaces/${space}/records?after=0`, { token: alex.token })
    ).json();
    expect(afterCp.latest).toBe(6);
    expect(afterCp.entries).toHaveLength(1);
    const remainingNumbers = afterCp.items.map((item) =>
      item.type === "record" ? item.record.number : item.stub.number,
    );
    expect(remainingNumbers).toEqual([2, 5, 6]);

    // After a 20 KB checkpoint (~27 KB wire), 15 KB of new changes (~20 KB)
    // is > 16 KB but <= checkpoint size -> NOT wanted.
    const a4 = await makeRecord(alex, space, key, { document: noteA, read: 6, payload: new Uint8Array(15_000) });
    const resA4 = parseRecordsAnswer(
      await (
        await server.request(`/spaces/${space}/records`, { method: "POST", token: alex.token, body: { records: [a4] } })
      ).json(),
    );
    expect(resA4).toEqual({ numbers: [7], checkpoints: [] });

    // Another 10 KB pushes changes since cp1 to ~34 KB > ~27 KB checkpoint -> wanted again!
    const a5 = await makeRecord(alex, space, key, { document: noteA, read: 7, payload: new Uint8Array(10_000) });
    const resA5 = parseRecordsAnswer(
      await (
        await server.request(`/spaces/${space}/records`, { method: "POST", token: alex.token, body: { records: [a5] } })
      ).json(),
    );
    expect(resA5).toEqual({ numbers: [8], checkpoints: [noteA] });

    // A second checkpoint covering read = 8 prunes cp1 (#6), a3 (#5), a4 (#7), and a5 (#8).
    const cp2 = await makeRecord(alex, space, key, {
      kind: "checkpoint",
      document: noteA,
      read: 8,
      payload: new Uint8Array(5_000),
    });
    const resCp2 = parseRecordsAnswer(
      await (
        await server.request(`/spaces/${space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [cp2] },
        })
      ).json(),
    );
    expect(resCp2).toEqual({ numbers: [9], checkpoints: [] });

    const finalPage: PageAnswer = await (
      await server.request(`/spaces/${space}/records?after=0`, { token: alex.token })
    ).json();
    expect(finalPage.items.map((item) => (item.type === "record" ? item.record.number : item.stub.number))).toEqual([
      2, 9,
    ]);
  });

  test("enforces personal rollback, signature/kind/duplicate guards, disabled users, latest-only checkpoints", async ({
    server,
    sql,
  }) => {
    const alex = await setupUser(server, "alex");
    const sam = await joinUser(server, alex, "sam");

    // POST /personal rolls back Space creation if initial records fail numbering (e.g. read >= number).
    const badPersonalId = randomUUID();
    const { entry: badEntry, key: badKey } = await writeOpenEntry(badPersonalId, sam);
    const badNameRec = await makeRecord(sam, badPersonalId, badKey, { document: nameDocument, read: 5 });
    const badPersonal = await server.request("/personal", {
      method: "POST",
      token: sam.token,
      body: { space: badPersonalId, entry: entryToWire(badEntry), records: [badNameRec] },
    });
    expect(badPersonal.status).toBe(400);
    expect(await sql`select id from spaces where id = ${badPersonalId}`).toHaveLength(0);

    const { space, key } = await createSpace(server, alex);
    const noteId = randomUUID();

    // Empty batch succeeds for writer, fails for reader/non-member.
    const emptyWrite = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: alex.token,
      body: { records: [] },
    });
    expect(emptyWrite.status).toBe(200);
    expect(parseRecordsAnswer(await emptyWrite.json())).toEqual({ numbers: [], checkpoints: [] });

    // Tampered signature, wrong author, wrong space, and conflicting duplicate IDs in one batch are refused.
    const valid = await makeRecord(alex, space, key, { document: noteId, read: 1 });
    const badSig = { ...valid, signature: encodeBase64(randomBytes(64)) };
    expect(
      (
        await server.request(`/spaces/${space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [badSig] },
        })
      ).status,
    ).toBe(400);

    const wrongAuthor = await makeRecord(sam, space, key, { document: noteId, read: 1 });
    expect(
      (
        await server.request(`/spaces/${space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [wrongAuthor] },
        })
      ).status,
    ).toBe(400);

    const dupId = randomUUID();
    const dupChange = await makeRecord(alex, space, key, { id: dupId, kind: "change", document: noteId, read: 1 });
    const dupCp = await makeRecord(alex, space, key, { id: dupId, kind: "checkpoint", document: noteId, read: 1 });
    expect(
      (
        await server.request(`/spaces/${space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [dupChange, dupCp] },
        })
      ).status,
    ).toBe(400);

    // wantedCheckpoints only asks the batch that carries the latest change for the document.
    const c1 = await makeRecord(alex, space, key, { document: noteId, read: 1, payload: new Uint8Array(10_000) });
    const c2 = await makeRecord(alex, space, key, { document: noteId, read: 1, payload: new Uint8Array(4_000) });
    const firstPush = parseRecordsAnswer(
      await (
        await server.request(`/spaces/${space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [c1, c2] },
        })
      ).json(),
    );
    expect(firstPush).toEqual({ numbers: [2, 3], checkpoints: [noteId] });

    const staleRetry = parseRecordsAnswer(
      await (
        await server.request(`/spaces/${space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [c1] },
        })
      ).json(),
    );
    expect(staleRetry).toEqual({ numbers: [2], checkpoints: [] });

    // Disabled user is refused with 403 disabled across space routes.
    await sql`update users set disabled = true where id = ${sam.id}`;
    expect((await server.request("/spaces", { token: sam.token })).status).toBe(403);
    expect((await server.request(`/spaces/${space}/records?after=0`, { token: sam.token })).status).toBe(403);
  });
});

describe("permanent erasure and tombstones (N8, N10)", () => {
  test("erases Pages and unreferenced Attachments atomically and enforces outdated/erased", async ({ server, sql }) => {
    const alex = await setupUser(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const { space, key } = await createSpace(server, alex);

    const erasedNoteId = randomUUID();
    const keptNoteId = randomUUID();
    const r1 = await makeRecord(alex, space, key, { document: erasedNoteId, read: 1 });
    const r2 = await makeRecord(alex, space, key, { document: keptNoteId, read: 1 });
    expect(
      (
        await server.request(`/spaces/${space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [r1, r2] },
        })
      ).status,
    ).toBe(200);

    const uploadAttachment = async (attachmentId: string, read: number) => {
      const recordId = randomUUID();
      const sealed = await sealAttachment(
        { space, document: attachmentId, id: recordId, key: 1, author: alex.id, read },
        { name: "photo.png", mime: "image/png", data: new Uint8Array([1, 2, 3, 4]) },
        key,
        alex.keys.signing,
      );
      const res = await server.request(`/spaces/${space}/attachments/${attachmentId}`, {
        method: "PUT",
        token: alex.token,
        headers: {
          "Content-Type": "application/octet-stream",
          [ATTACHMENT_HEADERS.recordId]: recordId,
          [ATTACHMENT_HEADERS.key]: "1",
          [ATTACHMENT_HEADERS.read]: String(read),
          [ATTACHMENT_HEADERS.signature]: encodeBase64(sealed.signature),
        },
        rawBody: new Uint8Array(sealed.sealed),
      });
      expect(res.status).toBe(200);
    };

    const erasedAttId = randomUUID();
    const keptAttId = randomUUID();
    await uploadAttachment(erasedAttId, 3);
    await uploadAttachment(keptAttId, 4);

    // Non-member and Reader cannot erase (N8).
    const samTree = await makeRecord(sam, space, key, { document: treeDocument, read: 5 });
    const nonMemberRes = await server.request(`/spaces/${space}/erase`, {
      method: "POST",
      token: sam.token,
      body: { read: 5, tree: samTree, notes: [erasedNoteId], attachments: [erasedAttId] },
    });
    expect(nonMemberRes.status).toBe(403);
    expect(parseRefusal(await nonMemberRes.json())?.error).toBe("not-a-member");

    await sql`insert into members (space_id, user_id, role) values (${space}, ${sam.id}, 'reader')`;
    const readerRes = await server.request(`/spaces/${space}/erase`, {
      method: "POST",
      token: sam.token,
      body: { read: 5, tree: samTree, notes: [erasedNoteId], attachments: [erasedAttId] },
    });
    expect(readerRes.status).toBe(403);
    expect(parseRefusal(await readerRes.json())?.error).toBe("read-only");

    // Stale read (< latest) is refused with 409 outdated (N8).
    const staleTree = await makeRecord(alex, space, key, { document: treeDocument, read: 4 });
    const outdatedRes = await server.request(`/spaces/${space}/erase`, {
      method: "POST",
      token: alex.token,
      body: { read: 4, tree: staleTree, notes: [erasedNoteId], attachments: [erasedAttId] },
    });
    expect(outdatedRes.status).toBe(409);
    expect(parseRefusal(await outdatedRes.json())?.error).toBe("outdated");

    // Non-tree document and future read (> latest) are refused with 400 bad-request; old key is 409 old-key.
    const wrongDoc = await makeRecord(alex, space, key, { document: erasedNoteId, read: 5 });
    expect(
      (
        await server.request(`/spaces/${space}/erase`, {
          method: "POST",
          token: alex.token,
          body: { read: 5, tree: wrongDoc, notes: [erasedNoteId], attachments: [] },
        })
      ).status,
    ).toBe(400);

    const futureTree = await makeRecord(alex, space, key, { document: treeDocument, read: 6 });
    const futureRes = await server.request(`/spaces/${space}/erase`, {
      method: "POST",
      token: alex.token,
      body: { read: 6, tree: futureTree, notes: [erasedNoteId], attachments: [] },
    });
    expect(futureRes.status).toBe(400);
    expect(parseRefusal(await futureRes.json())?.error).toBe("bad-request");

    const oldKeyTree = await makeRecord(alex, space, key, { document: treeDocument, read: 5, key: 2 });
    const oldKeyRes = await server.request(`/spaces/${space}/erase`, {
      method: "POST",
      token: alex.token,
      body: { read: 5, tree: oldKeyTree, notes: [erasedNoteId], attachments: [] },
    });
    expect(oldKeyRes.status).toBe(409);
    expect(parseRefusal(await oldKeyRes.json())?.error).toBe("old-key");

    // Both Attachments have stored bytes on disk before erasure.
    const filesBefore = await filesUnder(server.attachmentsDir);
    expect(filesBefore).toHaveLength(2);

    // Valid erase at latest === 5 numbers tree at 6, records tombstone, purges Page records & unreferenced Attachment.
    const eraseTree = await makeRecord(alex, space, key, { document: treeDocument, read: 5 });
    const eraseRes = await server.request(`/spaces/${space}/erase`, {
      method: "POST",
      token: alex.token,
      body: { read: 5, tree: eraseTree, notes: [erasedNoteId], attachments: [erasedAttId] },
    });
    expect(eraseRes.status).toBe(200);
    expect(parseEraseAnswer(await eraseRes.json())).toEqual({ number: 6 });

    // Idempotent retry (N16) returns the original number 6; mismatched signature with the same ID is refused.
    const retryEraseRes = await server.request(`/spaces/${space}/erase`, {
      method: "POST",
      token: alex.token,
      body: { read: 5, tree: eraseTree, notes: [erasedNoteId], attachments: [erasedAttId] },
    });
    expect(retryEraseRes.status).toBe(200);
    expect(parseEraseAnswer(await retryEraseRes.json())).toEqual({ number: 6 });

    const spoofedRetry = await makeRecord(alex, space, key, {
      document: treeDocument,
      read: 5,
      id: eraseTree.id,
      payload: new Uint8Array([9, 9, 9]),
    });
    expect(
      (
        await server.request(`/spaces/${space}/erase`, {
          method: "POST",
          token: alex.token,
          body: { read: 5, tree: spoofedRetry, notes: [erasedNoteId], attachments: [] },
        })
      ).status,
    ).toBe(400);

    // Erased Page records and unreferenced Attachment bytes on disk are gone; kept Page and kept Attachment remain.
    const remainingErased = await sql`select from records where space_id = ${space} and document = ${erasedNoteId}`;
    expect(remainingErased).toHaveLength(0);
    const remainingKept = await sql`select from records where space_id = ${space} and document = ${keptNoteId}`;
    expect(remainingKept).toHaveLength(1);
    const filesAfter = await filesUnder(server.attachmentsDir);
    expect(filesAfter).toHaveLength(1);
    expect(filesAfter[0]).toContain(keptAttId);
    expect((await server.request(`/spaces/${space}/attachments/${erasedAttId}`, { token: alex.token })).status).toBe(
      404,
    );
    expect((await server.request(`/spaces/${space}/attachments/${keptAttId}`, { token: alex.token })).status).toBe(200);

    // N10: fresh records targeting an erased Page are refused with 410 erased; other Pages still accept writes.
    const lateEdit = await makeRecord(alex, space, key, { document: erasedNoteId, read: 6 });
    const lateRes = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: alex.token,
      body: { records: [lateEdit] },
    });
    expect(lateRes.status).toBe(410);
    expect(parseRefusal(await lateRes.json())?.error).toBe("erased");

    const okEdit = await makeRecord(alex, space, key, { document: keptNoteId, read: 6 });
    const okRes = await server.request(`/spaces/${space}/records`, {
      method: "POST",
      token: alex.token,
      body: { records: [okEdit] },
    });
    expect(okRes.status).toBe(200);
    expect(parseRecordsAnswer(await okRes.json())).toEqual({ numbers: [7], checkpoints: [] });

    // Checkpoint-kind tree record on erase prunes earlier tree records <= read.
    const checkpointTree = await makeRecord(alex, space, key, {
      kind: "checkpoint",
      document: treeDocument,
      read: 7,
    });
    const cpEraseRes = await server.request(`/spaces/${space}/erase`, {
      method: "POST",
      token: alex.token,
      body: { read: 7, tree: checkpointTree, notes: [], attachments: [] },
    });
    expect(cpEraseRes.status).toBe(200);
    expect(parseEraseAnswer(await cpEraseRes.json())).toEqual({ number: 8 });
    const treeRows = await sql<{ number: string }[]>`
      select number from records where space_id = ${space} and document = ${treeDocument} order by number`;
    expect(treeRows.map((row) => Number(row.number))).toEqual([8]);
  });
});

describe("comment records (N5, N8, N10, N17)", () => {
  test("lets a Reader file comment-only batches, and refuses any other batch from them", async ({ server, sql }) => {
    const alex = await setupUser(server, "alex");
    const kim = await joinUser(server, alex, "kim");
    const { space, key } = await createSpace(server, alex);
    const noteId = randomUUID();
    const comment = (read: number) => makeRecord(kim, space, key, { kind: "comment", document: noteId, read });

    expect(await postRecords(server, kim, space, [await comment(1)])).toMatchObject({
      status: 403,
      error: "not-a-member",
    });
    await sql`insert into members (space_id, user_id, role) values (${space}, ${kim.id}, 'reader')`;

    expect(await postRecords(server, kim, space, [await comment(1), await comment(1)])).toEqual({
      status: 200,
      error: undefined,
      numbers: [2, 3],
    });
    expect(await kindsOf(server, kim, space, noteId)).toEqual(["comment", "comment"]);
    const [log] = await sql<{ latest: string }[]>`select latest from spaces where id = ${space}`;
    expect(Number(log?.latest)).toBe(3);

    const change = await makeRecord(kim, space, key, { document: noteId, read: 3 });
    const readOnly = { status: 403, error: "read-only" };
    expect(await postRecords(server, kim, space, [change])).toMatchObject(readOnly);
    expect(await postRecords(server, kim, space, [await comment(3), change])).toMatchObject(readOnly);
    expect(await postRecords(server, kim, space, [])).toMatchObject(readOnly);
    expect(await kindsOf(server, kim, space, noteId)).toEqual(["comment", "comment"]);

    // Oversized comment records (>128 KiB sealed) are refused with bad-request (N5).
    const oversized = await makeRecord(kim, space, key, {
      kind: "comment",
      document: noteId,
      read: 3,
      payload: new Uint8Array(maxCommentRecordBytes),
    });
    expect(await postRecords(server, kim, space, [oversized])).toMatchObject({ status: 400, error: "bad-request" });

    // Editors and the Owner file comments alongside their edits.
    const mixed = [
      await makeRecord(alex, space, key, { document: noteId, read: 3 }),
      await makeRecord(alex, space, key, { kind: "comment", document: noteId, read: 3 }),
    ];
    expect(await postRecords(server, alex, space, mixed)).toMatchObject({ status: 200, numbers: [4, 5] });
  });

  test("keeps comments through a checkpoint, erases them with their Page, and refuses them afterwards", async ({
    server,
  }) => {
    const alex = await setupUser(server, "alex");
    const { space, key } = await createSpace(server, alex);
    const noteId = randomUUID();
    const records = [
      await makeRecord(alex, space, key, { document: noteId, read: 1 }),
      await makeRecord(alex, space, key, { kind: "comment", document: noteId, read: 1 }),
      await makeRecord(alex, space, key, { document: noteId, read: 1 }),
    ];
    expect(await postRecords(server, alex, space, records)).toMatchObject({ status: 200, numbers: [2, 3, 4] });

    const checkpoint = await makeRecord(alex, space, key, { kind: "checkpoint", document: noteId, read: 4 });
    expect(await postRecords(server, alex, space, [checkpoint])).toMatchObject({ status: 200, numbers: [5] });
    expect(await kindsOf(server, alex, space, noteId)).toEqual(["comment", "checkpoint"]);

    const tree = await makeRecord(alex, space, key, { document: treeDocument, read: 5 });
    const erased = await server.request(`/spaces/${space}/erase`, {
      method: "POST",
      token: alex.token,
      body: { read: 5, tree, notes: [noteId], attachments: [] },
    });
    expect(erased.status).toBe(200);
    expect(await kindsOf(server, alex, space, noteId)).toEqual([]);

    const late = await makeRecord(alex, space, key, { kind: "comment", document: noteId, read: 6 });
    expect(await postRecords(server, alex, space, [late])).toMatchObject({ status: 410, error: "erased" });
  });

  test("erases superseded comment records by author and whole threads only by their creator", async ({
    server,
    sql,
  }) => {
    const alex = await setupUser(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const { space, key } = await createSpace(server, alex);
    await sql`insert into members (space_id, user_id, role) values (${space}, ${sam.id}, 'reader')`;

    const noteId = randomUUID();
    const otherNoteId = randomUUID();
    const threadId = randomUUID();
    const samCreateId = threadId;
    const alexReplyId = randomUUID();
    const samEditId = randomUUID();
    const samDeleteId = randomUUID();

    // A non-opening record (`id !== thread`) cannot establish a new thread or claim creator ownership.
    const strayReply = await makeRecord(alex, space, key, {
      kind: "comment",
      document: noteId,
      thread: threadId,
      id: randomUUID(),
      read: 1,
    });
    expect(await postRecords(server, alex, space, [strayReply])).toMatchObject({ status: 400, error: "bad-request" });

    // Sam (Reader) creates a thread; Alex (Owner) replies.
    const samCreate = await makeRecord(sam, space, key, {
      kind: "comment",
      document: noteId,
      thread: threadId,
      id: samCreateId,
      read: 1,
    });
    expect(await postRecords(server, sam, space, [samCreate])).toMatchObject({ status: 200, numbers: [2] });

    const alexReply = await makeRecord(alex, space, key, {
      kind: "comment",
      document: noteId,
      thread: threadId,
      id: alexReplyId,
      read: 2,
    });
    expect(await postRecords(server, alex, space, [alexReply])).toMatchObject({ status: 200, numbers: [3] });

    // Cross-Page thread reuse is refused.
    const wrongPage = await makeRecord(sam, space, key, {
      kind: "comment",
      document: otherNoteId,
      thread: threadId,
      read: 3,
    });
    expect(await postRecords(server, sam, space, [wrongPage])).toMatchObject({ status: 400, error: "bad-request" });

    // Sam cannot target Alex's reply ID in `erases`.
    const forgedTarget = await makeRecord(sam, space, key, {
      kind: "comment",
      document: noteId,
      thread: threadId,
      erases: alexReplyId,
      read: 3,
    });
    expect(await postRecords(server, sam, space, [forgedTarget])).toMatchObject({ status: 400, error: "bad-request" });

    // Sam edits their opening comment twice: each edit erases the prior record for that comment slot,
    // and retrying the erased record ID returns its original number without resurrecting it (N16).
    const samEdit = await makeRecord(sam, space, key, {
      kind: "comment",
      document: noteId,
      thread: threadId,
      id: samEditId,
      erases: samCreateId,
      read: 3,
    });
    expect(await postRecords(server, sam, space, [samEdit])).toMatchObject({ status: 200, numbers: [4] });
    expect(await postRecords(server, sam, space, [samCreate, samEdit])).toMatchObject({ status: 200, numbers: [2, 4] });
    const afterEdit = await sql<{ id: string }[]>`
      select id from records where space_id = ${space} and kind = 'comment' order by number`;
    expect(afterEdit.map((row) => row.id)).toEqual([alexReplyId, samEditId]);
    // Pulled edited comment carries Server-authoritative `origin` (2) and `createdAt` matching samCreate.
    const pulledPage = await server.request(`/spaces/${space}/records?after=0`, { token: alex.token });
    expect(pulledPage.status).toBe(200);
    const pulledBody: PageAnswer = await pulledPage.json();
    const pulledEdit = pulledBody.items.find((item) => item.type === "record" && item.record.id === samEditId);
    expect(pulledEdit?.type === "record" ? pulledEdit.record.origin : undefined).toBe(2);
    expect(pulledEdit?.type === "record" ? typeof pulledEdit.record.createdAt : undefined).toBe("number");

    // Alex (not the thread creator) cannot erase the thread, even though Alex's reply now has the lowest number.
    const forgedErase = await makeRecord(alex, space, key, {
      kind: "comment",
      document: noteId,
      thread: threadId,
      erases: "thread",
      read: 4,
    });
    expect(await postRecords(server, alex, space, [forgedErase])).toMatchObject({ status: 400, error: "bad-request" });

    // Alex deletes their reply with `erases: "delete:<replyId>"`; a late offline edit of that reply is dropped.
    const alexReplyDeleteId = randomUUID();
    const alexReplyDelete = await makeRecord(alex, space, key, {
      kind: "comment",
      document: noteId,
      thread: threadId,
      id: alexReplyDeleteId,
      erases: `delete:${alexReplyId}`,
      read: 4,
    });
    expect(await postRecords(server, alex, space, [alexReplyDelete])).toMatchObject({ status: 200, numbers: [5] });
    const staleReplyEdit = await makeRecord(alex, space, key, {
      kind: "comment",
      document: noteId,
      thread: threadId,
      erases: alexReplyId,
      read: 4,
    });
    expect(await postRecords(server, alex, space, [staleReplyEdit])).toMatchObject({ status: 200, numbers: [6] });
    const afterReplyDelete = await sql<{ id: string; erases: string | null }[]>`
      select id, erases from records where space_id = ${space} and kind = 'comment' order by number`;
    expect(afterReplyDelete.map((row) => row.id)).toEqual([samEditId, alexReplyDeleteId]);

    // Sam (the thread creator) deletes the thread: every prior record (including Alex's reply) is physically erased.
    const samDelete = await makeRecord(sam, space, key, {
      kind: "comment",
      document: noteId,
      thread: threadId,
      id: samDeleteId,
      erases: "thread",
      read: 6,
    });
    expect(await postRecords(server, sam, space, [samDelete])).toMatchObject({ status: 200, numbers: [7] });
    // A late offline reply arriving after thread deletion is numbered idempotently but never stored in `records`.
    const lateReply = await makeRecord(alex, space, key, {
      kind: "comment",
      document: noteId,
      thread: threadId,
      read: 6,
    });
    expect(await postRecords(server, alex, space, [lateReply])).toMatchObject({ status: 200, numbers: [8] });
    expect(await postRecords(server, alex, space, [lateReply])).toMatchObject({ status: 200, numbers: [8] });
    const afterDelete = await sql<{ id: string; erases: string | null }[]>`
      select id, erases from records where space_id = ${space} and kind = 'comment' order by number`;
    expect(afterDelete).toEqual([{ id: samDeleteId, erases: "thread" }]);

    // N14: reusing an erased comment record ID on POST /spaces/:id/erase is refused with 400.
    const reusedTree = await makeRecord(alex, space, key, { document: treeDocument, id: samCreateId, read: 8 });
    const reusedErase = await server.request(`/spaces/${space}/erase`, {
      method: "POST",
      token: alex.token,
      body: { read: 8, tree: reusedTree, notes: [noteId], attachments: [] },
    });
    expect(reusedErase.status).toBe(400);

    // Erasing the Page cleans up `comment_threads`, `comment_authors`, and `record_ids` for that Page too.
    const tree = await makeRecord(alex, space, key, { document: treeDocument, read: 8 });
    const erased = await server.request(`/spaces/${space}/erase`, {
      method: "POST",
      token: alex.token,
      body: { read: 8, tree, notes: [noteId], attachments: [] },
    });
    expect(erased.status).toBe(200);
    const remainingThreads = await sql<{ thread_id: string }[]>`
      select thread_id from comment_threads where space_id = ${space} and document = ${noteId}`;
    const remainingAuthors = await sql<{ comment_id: string }[]>`
      select comment_id from comment_authors where space_id = ${space} and document = ${noteId}`;
    const remainingIds = await sql<{ id: string }[]>`
      select id from record_ids where space_id = ${space} and document = ${noteId}`;
    expect(remainingThreads).toEqual([]);
    expect(remainingAuthors).toEqual([]);
    expect(remainingIds).toEqual([]);
    // N16: retrying a `change` record after a `checkpoint` pruned it from `records` still returns its original number.
    const note2 = randomUUID();
    const change = await makeRecord(alex, space, key, { document: note2, read: 9 });
    expect(await postRecords(server, alex, space, [change])).toMatchObject({ status: 200, numbers: [10] });
    const checkpoint = await makeRecord(alex, space, key, { kind: "checkpoint", document: note2, read: 10 });
    expect(await postRecords(server, alex, space, [checkpoint])).toMatchObject({ status: 200, numbers: [11] });
    expect(await postRecords(server, alex, space, [change])).toMatchObject({ status: 200, numbers: [10] });

    // Filing an opening edit before the original `create` reserves the slot so a late original is never stored.
    const offlineThread = randomUUID();
    const offlineEditId = randomUUID();
    const offlineEdit = await makeRecord(alex, space, key, {
      kind: "comment",
      document: note2,
      thread: offlineThread,
      id: offlineEditId,
      erases: offlineThread,
      read: 11,
    });
    expect(await postRecords(server, alex, space, [offlineEdit])).toMatchObject({ status: 200, numbers: [12] });
    const lateOriginal = await makeRecord(alex, space, key, {
      kind: "comment",
      document: note2,
      thread: offlineThread,
      id: offlineThread,
      read: 11,
    });
    expect(await postRecords(server, alex, space, [lateOriginal])).toMatchObject({ status: 200, numbers: [13] });
    const offlineThreadRows = await sql<{ id: string }[]>`
      select id from records where space_id = ${space} and kind = 'comment' and thread = ${offlineThread}`;
    expect(offlineThreadRows.map((row) => row.id)).toEqual([offlineEditId]);
  });

  test("refuses comments in a Personal Space's first records", async ({ server }) => {
    const alex = await setupUser(server, "alex");
    const personalId = randomUUID();
    const { entry, key } = await writeOpenEntry(personalId, alex);
    const name = await makeRecord(alex, personalId, key, { document: nameDocument, read: 0 });
    const comment = await makeRecord(alex, personalId, key, { kind: "comment", document: randomUUID(), read: 0 });
    const res = await server.request("/personal", {
      method: "POST",
      token: alex.token,
      body: { space: personalId, entry: entryToWire(entry), records: [name, comment] },
    });
    expect(res.status).toBe(400);
    expect(parseRefusal(await res.json())?.error).toBe("bad-request");
  });
});

describe("version records (N5, N8 to N11, N16, N17)", () => {
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;

  /** The Page's `version` records as `user` reads them, oldest number first, with their `saved` times. */
  async function versionsOf(server: TestServer, user: TestUser, space: string, document: string) {
    const page: PageAnswer = await (
      await server.request(`/spaces/${space}/records?after=0`, { token: user.token })
    ).json();
    return page.items.flatMap((item) => {
      const parsed = parsePageItem(item);
      if (parsed?.type !== "record" || parsed.record.kind !== "version" || parsed.record.document !== document) {
        return [];
      }
      return [{ id: parsed.record.id, saved: parsed.record.saved, number: parsed.record.number }];
    });
  }

  test("files Owners' and Editors' Versions with their save times and refuses everyone else's", async ({
    server,
    sql,
  }) => {
    const alex = await setupUser(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");
    const { space, key } = await createSpace(server, alex);
    await sql`insert into members (space_id, user_id, role) values (${space}, ${sam.id}, 'editor')`;
    const noteId = randomUUID();
    const saved = server.now().getTime() - hour;
    const version = (user: TestUser, read: number) =>
      makeRecord(user, space, key, { kind: "version", document: noteId, read, saved });

    const own = await version(alex, 1);
    expect(await postRecords(server, alex, space, [own])).toMatchObject({ status: 200, numbers: [2] });
    expect(await postRecords(server, sam, space, [await version(sam, 2)])).toMatchObject({
      status: 200,
      numbers: [3],
    });
    expect(await postRecords(server, kim, space, [await version(kim, 3)])).toMatchObject({
      status: 403,
      error: "not-a-member",
    });
    await sql`insert into members (space_id, user_id, role) values (${space}, ${kim.id}, 'reader')`;
    expect(await postRecords(server, kim, space, [await version(kim, 3)])).toMatchObject({
      status: 403,
      error: "read-only",
    });
    const mixed = [await version(kim, 3), await makeRecord(kim, space, key, { kind: "comment", document: noteId })];
    expect(await postRecords(server, kim, space, mixed)).toMatchObject({ status: 403, error: "read-only" });

    const versions = await versionsOf(server, kim, space, noteId);
    expect(versions.map(({ saved: at, number }) => ({ at, number }))).toEqual([
      { at: saved, number: 2 },
      { at: saved, number: 3 },
    ]);
    const [row] = await sql<{ saved: string }[]>`select saved from records where id = ${own.id}`;
    expect(Number(row?.saved)).toBe(saved);

    // Resending a filed Version answers its number again (N16).
    expect(await postRecords(server, alex, space, [own])).toMatchObject({ status: 200, numbers: [2] });

    const oversized = await makeRecord(alex, space, key, {
      kind: "version",
      document: noteId,
      read: 3,
      saved,
      payload: new Uint8Array(maxVersionRecordBytes),
    });
    expect(await postRecords(server, alex, space, [oversized])).toMatchObject({ status: 400, error: "bad-request" });
    const onTree = { ...(await version(alex, 3)), document: treeDocument };
    expect(await postRecords(server, alex, space, [onTree])).toMatchObject({ status: 400, error: "bad-request" });
  });

  test("thins a Page's Versions as each new one is filed, keeping thinned IDs numbered (N11, N16)", async ({
    server,
    sql,
  }) => {
    const alex = await setupUser(server, "alex");
    const { space, key } = await createSpace(server, alex);
    const noteId = randomUUID();
    const otherNoteId = randomUUID();
    const now = server.now().getTime();
    const dayStart = Math.floor((now - 3 * day) / day) * day;
    const version = (document: string, saved: number) =>
      makeRecord(alex, space, key, { kind: "version", document, read: 1, saved });

    const morning = await version(noteId, dayStart + hour);
    const noon = await version(noteId, dayStart + 12 * hour);
    const recent = await version(noteId, now - hour);
    const elsewhere = await version(otherNoteId, dayStart + hour);
    expect(await postRecords(server, alex, space, [morning, elsewhere, recent])).toMatchObject({
      status: 200,
      numbers: [2, 3, 4],
    });
    expect((await versionsOf(server, alex, space, noteId)).map(({ id }) => id)).toEqual([morning.id, recent.id]);

    // A later Version of the same UTC day replaces the earlier one; other Pages keep theirs.
    expect(await postRecords(server, alex, space, [noon])).toMatchObject({ status: 200, numbers: [5] });
    expect((await versionsOf(server, alex, space, noteId)).map(({ id }) => id)).toEqual([recent.id, noon.id]);
    expect((await versionsOf(server, alex, space, otherNoteId)).map(({ id }) => id)).toEqual([elsewhere.id]);

    // The thinned Version keeps its number on a resend, and stays gone.
    expect(await postRecords(server, alex, space, [morning])).toMatchObject({ status: 200, numbers: [2] });
    expect((await versionsOf(server, alex, space, noteId)).map(({ id }) => id)).toEqual([recent.id, noon.id]);
    const [reserved] = await sql<{ number: string }[]>`select number from record_ids where id = ${morning.id}`;
    expect(Number(reserved?.number)).toBe(2);

    // An offline Version older than one already kept for its day is numbered and dropped at once,
    // without thinning unrelated existing Versions from other days.
    const late = await version(noteId, dayStart + 2 * hour);
    expect(await postRecords(server, alex, space, [late])).toMatchObject({ status: 200, numbers: [6] });
    expect((await versionsOf(server, alex, space, noteId)).map(({ id }) => id)).toEqual([recent.id, noon.id]);

    // Even when time advances past 24h for two previously-kept Versions, a superseded late offline Version
    // drops only itself and leaves existing Versions untouched so other Devices stay converged.
    const recent2 = await version(noteId, now - hour);
    expect(await postRecords(server, alex, space, [recent2])).toMatchObject({ status: 200, numbers: [7] });
    expect((await versionsOf(server, alex, space, noteId)).map(({ id }) => id)).toEqual([
      recent.id,
      noon.id,
      recent2.id,
    ]);
    server.wait(3 * day);
    const late2 = await version(noteId, dayStart + hour);
    expect(await postRecords(server, alex, space, [late2])).toMatchObject({ status: 200, numbers: [8] });
    expect((await versionsOf(server, alex, space, noteId)).map(({ id }) => id)).toEqual([
      recent.id,
      noon.id,
      recent2.id,
    ]);
  });

  test("keeps Versions through a checkpoint, erases them with their Page, and refuses them afterwards", async ({
    server,
  }) => {
    const alex = await setupUser(server, "alex");
    const { space, key } = await createSpace(server, alex);
    const noteId = randomUUID();
    const saved = server.now().getTime();
    const records = [
      await makeRecord(alex, space, key, { document: noteId, read: 1 }),
      await makeRecord(alex, space, key, { kind: "version", document: noteId, read: 1, saved }),
      await makeRecord(alex, space, key, { document: noteId, read: 1 }),
    ];
    expect(await postRecords(server, alex, space, records)).toMatchObject({ status: 200, numbers: [2, 3, 4] });
    const checkpoint = await makeRecord(alex, space, key, { kind: "checkpoint", document: noteId, read: 4 });
    expect(await postRecords(server, alex, space, [checkpoint])).toMatchObject({ status: 200, numbers: [5] });
    expect(await kindsOf(server, alex, space, noteId)).toEqual(["version", "checkpoint"]);

    const tree = await makeRecord(alex, space, key, { document: treeDocument, read: 5 });
    const erased = await server.request(`/spaces/${space}/erase`, {
      method: "POST",
      token: alex.token,
      body: { read: 5, tree, notes: [noteId], attachments: [] },
    });
    expect(erased.status).toBe(200);
    expect(await kindsOf(server, alex, space, noteId)).toEqual([]);

    const late = await makeRecord(alex, space, key, { kind: "version", document: noteId, read: 6, saved });
    expect(await postRecords(server, alex, space, [late])).toMatchObject({ status: 410, error: "erased" });
    expect(await postRecords(server, alex, space, [records[1] ?? late])).toMatchObject({
      status: 410,
      error: "erased",
    });
  });

  test("refuses Versions in a Personal Space's first records", async ({ server }) => {
    const alex = await setupUser(server, "alex");
    const personalId = randomUUID();
    const { entry, key } = await writeOpenEntry(personalId, alex);
    const name = await makeRecord(alex, personalId, key, { document: nameDocument, read: 0 });
    const version = await makeRecord(alex, personalId, key, { kind: "version", document: randomUUID(), read: 0 });
    const res = await server.request("/personal", {
      method: "POST",
      token: alex.token,
      body: { space: personalId, entry: entryToWire(entry), records: [name, version] },
    });
    expect(res.status).toBe(400);
    expect(parseRefusal(await res.json())?.error).toBe("bad-request");
  });
});

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  decodeBase64,
  encodeBase64,
  newUserKeys,
  parseAttachmentUploadAnswer,
  parseCreatedInviteAnswer,
  parseRefusal,
  parseSessionAnswer,
  parseSpaceEvent,
  type NewUserBody,
  type PageAnswer,
  type SpaceKey,
  type UserKeys,
} from "@jukpo/core";
import {
  ATTACHMENT_HEADERS,
  ATTACHMENT_MAX_BYTES,
  openAttachment,
  sealAttachment,
  type AttachmentPayload,
  type NumberedAttachment,
} from "@jukpo/core/attachment";
import { entryToWire, writeOpenEntry } from "@jukpo/core/membership";
import { parsePageItem, recordToWire, sealRecord, type SealedRecord } from "@jukpo/core/record";
import { describe, expect } from "vitest";
import { createDiskAttachmentVolume } from "./attachment-volume";
import { sweepAttachments } from "./attachments";
import { test, type TestServer } from "./test-app";

type TestUser = { id: string; username: string; token: string; keys: UserKeys };

type Upload = {
  space: string;
  attachment: string;
  record: SealedRecord;
};

function userBody(username: string, keys: UserKeys): NewUserBody {
  return {
    username,
    displayName: "",
    salt: encodeBase64(randomBytes(16)),
    proof: encodeBase64(randomBytes(32)),
    wrappedKeys: encodeBase64(randomBytes(105)),
    recoveryProof: encodeBase64(randomBytes(32)),
    recoveryWrappedKeys: encodeBase64(randomBytes(105)),
    encryptionKey: encodeBase64(keys.encryption.publicKey),
    signingKey: encodeBase64(keys.signing.publicKey),
  };
}

async function setupUser(server: TestServer): Promise<TestUser> {
  const keys = await newUserKeys();
  const res = await server.request("/setup", {
    method: "POST",
    body: { setupCode: (await server.setupCode()) ?? "", serverName: "The House", ...userBody("alex", keys) },
  });
  const session = parseSessionAnswer(await res.json());
  if (!session) throw new Error("Expected setup session");
  return { id: session.userId, username: "alex", token: session.token, keys };
}

async function joinUser(server: TestServer, admin: TestUser, username: string): Promise<TestUser> {
  const invite = parseCreatedInviteAnswer(
    await (await server.request("/invites", { method: "POST", token: admin.token })).json(),
  );
  if (!invite) throw new Error("Expected invite");
  const keys = await newUserKeys();
  const res = await server.request("/join", {
    method: "POST",
    body: { token: invite.token, ...userBody(username, keys) },
  });
  const session = parseSessionAnswer(await res.json());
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

async function sealUpload(
  user: TestUser,
  space: string,
  key: SpaceKey,
  payload: AttachmentPayload,
  options: { read?: number; keyNumber?: number } = {},
): Promise<Upload> {
  const attachment = randomUUID();
  const header = {
    space,
    document: attachment,
    id: randomUUID(),
    key: options.keyNumber ?? 1,
    author: user.id,
    read: options.read ?? 1,
  };
  return { space, attachment, record: await sealAttachment(header, payload, key, user.keys.signing) };
}

function headersOf(record: SealedRecord): Record<string, string> {
  return {
    [ATTACHMENT_HEADERS.recordId]: record.id,
    [ATTACHMENT_HEADERS.key]: String(record.key),
    [ATTACHMENT_HEADERS.read]: String(record.read),
    [ATTACHMENT_HEADERS.signature]: encodeBase64(record.signature),
  };
}

function put(
  server: TestServer,
  user: TestUser,
  upload: Upload,
  override: {
    headers?: Record<string, string>;
    body?: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>;
    contentType?: string;
  } = {},
): Promise<Response> {
  return server.request(`/spaces/${upload.space}/attachments/${upload.attachment}`, {
    method: "PUT",
    token: user.token,
    headers: { ...headersOf(upload.record), ...override.headers },
    rawBody: override.body ?? Uint8Array.from(upload.record.sealed),
    ...(override.contentType === undefined ? {} : { contentType: override.contentType }),
  });
}

async function refusalOf(res: Response): Promise<string | undefined> {
  return parseRefusal(await res.json())?.error;
}

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

/** Streams `total` zero bytes in 1 MiB chunks without a Content-Length. */
function zeros(total: number): ReadableStream<Uint8Array> {
  const chunk = new Uint8Array(1024 * 1024);
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent >= total) return controller.close();
      const size = Math.min(chunk.length, total - sent);
      controller.enqueue(chunk.subarray(0, size));
      sent += size;
    },
  });
}

function untouchedStream(): { stream: ReadableStream<Uint8Array>; pulled: () => boolean } {
  let wasPulled = false;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        wasPulled = true;
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, pulled: () => wasPulled };
}

async function download(server: TestServer, user: TestUser, upload: Upload): Promise<Response> {
  return server.request(`/spaces/${upload.space}/attachments/${upload.attachment}`, { token: user.token });
}

describe("attachment upload and download (F1 to F5)", () => {
  test("streams a sealed Attachment up and down, lists its stub in log order, and announces it", async ({ server }) => {
    const alex = await setupUser(server);
    const { space, key } = await createSpace(server, alex);
    const events = (await server.request("/events", { token: alex.token })).body?.getReader();
    if (!events) throw new Error("Expected events stream");

    const change = recordToWire(
      await sealRecord(
        { space, kind: "change", document: randomUUID(), id: randomUUID(), key: 1, author: alex.id, read: 1 },
        Uint8Array.of(1),
        key,
        alex.keys.signing,
      ),
    );
    expect(
      (
        await server.request(`/spaces/${space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [change] },
        })
      ).status,
    ).toBe(200);

    const payload = { name: "photo 🌅.png", mime: "image/png", data: new Uint8Array(randomBytes(200_000)) };
    const upload = await sealUpload(alex, space, key, payload, { read: 2 });
    const res = await put(server, alex, upload);
    expect(res.status).toBe(200);
    const answer = parseAttachmentUploadAnswer(await res.json());
    expect(answer).toEqual({ number: 3, at: server.now().getTime() });

    const got = await download(server, alex, upload);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("application/octet-stream");
    expect(got.headers.get("content-length")).toBe(String(upload.record.sealed.length));
    expect(got.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    const record: NumberedAttachment = {
      space,
      kind: "attachment",
      document: upload.attachment,
      id: got.headers.get(ATTACHMENT_HEADERS.recordId) ?? "",
      key: Number(got.headers.get(ATTACHMENT_HEADERS.key)),
      author: got.headers.get(ATTACHMENT_HEADERS.author) ?? "",
      read: Number(got.headers.get(ATTACHMENT_HEADERS.read)),
      number: Number(got.headers.get(ATTACHMENT_HEADERS.number)),
      at: Number(got.headers.get(ATTACHMENT_HEADERS.at)),
      signature: decodeBase64(got.headers.get(ATTACHMENT_HEADERS.signature) ?? "") ?? new Uint8Array(),
      sealed: new Uint8Array(await got.arrayBuffer()),
    };
    expect(record).toMatchObject({ id: upload.record.id, number: 3, read: 2, author: alex.id });
    const opened = await openAttachment(record, {
      space,
      key: (n) => (n === 1 ? key : undefined),
      member: (id) => (id === alex.id ? { signing: alex.keys.signing.publicKey, role: "owner" } : undefined),
    });
    expect(opened).toEqual({ ok: true, attachment: payload });

    const page: PageAnswer = await (
      await server.request(`/spaces/${space}/records?after=0`, { token: alex.token })
    ).json();
    expect(page.latest).toBe(3);
    const items = page.items.map(parsePageItem);
    expect(items.map((item) => item?.type)).toEqual(["record", "attachment-stub"]);
    expect(items[1]).toEqual({
      type: "attachment-stub",
      stub: {
        space,
        document: upload.attachment,
        id: upload.record.id,
        key: 1,
        author: alex.id,
        read: 2,
        number: 3,
        at: server.now().getTime(),
        signature: upload.record.signature,
      },
    });

    const decoder = new TextDecoder();
    let text = "";
    while (text.split("\n").filter(Boolean).length < 2) {
      const { value, done } = await events.read();
      if (done) break;
      text += decoder.decode(value);
    }
    await events.cancel();
    const latest = text
      .split("\n")
      .filter(Boolean)
      .map((line) => parseSpaceEvent(JSON.parse(line))?.latest);
    expect(latest).toEqual([2, 3]);
  });

  test("accepts exactly 50 MB and refuses larger bodies by Content-Length or by count, leaving no files (F2)", async ({
    server,
  }) => {
    const alex = await setupUser(server);
    const { space, key } = await createSpace(server, alex);

    const overhead = 24 + 16 + 5 + "big.bin".length + "application/octet-stream".length;
    const big = await sealUpload(alex, space, key, {
      name: "big.bin",
      mime: "application/octet-stream",
      data: new Uint8Array(ATTACHMENT_MAX_BYTES - overhead),
    });
    expect(big.record.sealed.length).toBe(ATTACHMENT_MAX_BYTES);
    const accepted = await put(server, alex, big);
    expect(accepted.status).toBe(200);
    expect((await download(server, alex, big)).headers.get("content-length")).toBe(String(ATTACHMENT_MAX_BYTES));

    const small = await sealUpload(alex, space, key, { name: "a", mime: "b", data: Uint8Array.of(1) });
    const declaredBody = untouchedStream();
    const declared = await put(server, alex, small, {
      headers: { "content-length": String(ATTACHMENT_MAX_BYTES + 1) },
      body: declaredBody.stream,
    });
    expect(declared.status).toBe(413);
    expect(await refusalOf(declared)).toBe("too-large");
    expect(declaredBody.pulled()).toBe(false);

    const counted = await put(server, alex, small, { body: zeros(ATTACHMENT_MAX_BYTES + 1) });
    expect(counted.status).toBe(413);
    expect(await refusalOf(counted)).toBe("too-large");

    const empty = await put(server, alex, small, { body: new Uint8Array() });
    expect(await refusalOf(empty)).toBe("bad-request");

    expect(await filesUnder(server.attachmentsDir)).toEqual([join(server.attachmentsDir, space, big.attachment)]);
  });

  test("refuses any tampered signed header, path, signature, or byte, leaving no files (F1)", async ({ server }) => {
    const alex = await setupUser(server);
    const { space, key } = await createSpace(server, alex);
    const other = await createSpace(server, alex);
    const upload = await sealUpload(alex, space, key, { name: "a.txt", mime: "text/plain", data: Uint8Array.of(1, 2) });

    const flippedSignature = upload.record.signature.slice();
    flippedSignature.set([(flippedSignature.at(0) ?? 0) ^ 1], 0);
    const flippedBody = Uint8Array.from(upload.record.sealed);
    flippedBody.set([(flippedBody.at(-1) ?? 0) ^ 1], flippedBody.length - 1);

    const tampered: Response[] = [
      await put(server, alex, upload, { headers: { [ATTACHMENT_HEADERS.recordId]: randomUUID() } }),
      await put(server, alex, upload, { headers: { [ATTACHMENT_HEADERS.key]: "2" } }),
      await put(server, alex, upload, { headers: { [ATTACHMENT_HEADERS.read]: "0" } }),
      await put(server, alex, upload, { headers: { [ATTACHMENT_HEADERS.signature]: encodeBase64(flippedSignature) } }),
      await put(server, alex, { ...upload, attachment: randomUUID() }),
      await put(server, alex, { ...upload, space: other.space }),
      await put(server, alex, upload, { body: flippedBody }),
    ];
    for (const res of tampered) {
      expect(res.status).toBe(400);
      expect(await refusalOf(res)).toBe("bad-request");
    }

    const malformed: Response[] = [
      await put(server, alex, upload, { headers: { [ATTACHMENT_HEADERS.recordId]: "nope" } }),
      await put(server, alex, upload, { headers: { [ATTACHMENT_HEADERS.key]: "0" } }),
      await put(server, alex, upload, { headers: { [ATTACHMENT_HEADERS.read]: "-1" } }),
      await put(server, alex, upload, { headers: { [ATTACHMENT_HEADERS.signature]: encodeBase64(randomBytes(63)) } }),
      await server.request(`/spaces/${space}/attachments/${upload.attachment}`, {
        method: "PUT",
        token: alex.token,
        headers: headersOf(upload.record),
        rawBody: Uint8Array.from(upload.record.sealed),
        contentType: "application/json",
      }),
      await put(server, alex, { ...upload, attachment: "not-a-uuid" }),
    ];
    for (const res of malformed) expect(await refusalOf(res)).toBe("bad-request");

    expect(await filesUnder(server.attachmentsDir)).toEqual([]);
    expect((await put(server, alex, upload)).status).toBe(200);
  });

  test("enforces sessions, membership, roles, key, read, and idempotent retries (F4, N5, N12, N16)", async ({
    server,
    sql,
  }) => {
    const alex = await setupUser(server);
    const sam = await joinUser(server, alex, "sam");
    const { space, key } = await createSpace(server, alex);
    const payload = { name: "a.txt", mime: "text/plain", data: Uint8Array.of(1) };
    const upload = await sealUpload(alex, space, key, payload);

    const loggedOut = await server.request(`/spaces/${space}/attachments/${upload.attachment}`, {
      method: "PUT",
      headers: headersOf(upload.record),
      rawBody: Uint8Array.from(upload.record.sealed),
    });
    expect(await refusalOf(loggedOut)).toBe("logged-out");
    expect(await refusalOf(await download(server, { ...alex, token: "nope" }, upload))).toBe("logged-out");

    const tmpDir = join(server.attachmentsDir, ".tmp");
    const samUpload = await sealUpload(sam, space, key, payload);
    const nonMemberBody = untouchedStream();
    expect(await refusalOf(await put(server, sam, samUpload, { body: nonMemberBody.stream }))).toBe("not-a-member");
    expect(nonMemberBody.pulled()).toBe(false);
    expect(await filesUnder(tmpDir).catch(() => [])).toEqual([]);

    const first = await put(server, alex, upload);
    const numbered = parseAttachmentUploadAnswer(await first.json());
    expect(numbered).toEqual({ number: 2, at: server.now().getTime() });
    expect(await refusalOf(await download(server, sam, upload))).toBe("not-a-member");
    expect((await download(server, alex, { ...upload, attachment: randomUUID() })).status).toBe(404);

    await sql`insert into members (space_id, user_id, role) values (${space}, ${sam.id}, 'reader')`;
    expect((await download(server, sam, upload)).status).toBe(200);
    const readOnlyBody = untouchedStream();
    expect(await refusalOf(await put(server, sam, samUpload, { body: readOnlyBody.stream }))).toBe("read-only");
    expect(readOnlyBody.pulled()).toBe(false);
    expect(await filesUnder(tmpDir).catch(() => [])).toEqual([]);

    server.wait(60_000);
    await sql`update spaces set key = 2 where id = ${space}`;
    const retry = await put(server, alex, upload);
    expect(retry.status).toBe(200);
    expect(parseAttachmentUploadAnswer(await retry.json())).toEqual(numbered);
    expect(await refusalOf(await put(server, alex, await sealUpload(alex, space, key, payload, { read: 2 })))).toBe(
      "old-key",
    );
    await sql`update spaces set key = 1 where id = ${space}`;

    const sameAttachment = await sealAttachment(
      { space, document: upload.attachment, id: randomUUID(), key: 1, author: alex.id, read: 2 },
      payload,
      key,
      alex.keys.signing,
    );
    expect(await refusalOf(await put(server, alex, { ...upload, record: sameAttachment }))).toBe("bad-request");

    const reusedId = await sealAttachment(
      { space, document: randomUUID(), id: upload.record.id, key: 1, author: alex.id, read: 2 },
      payload,
      key,
      alex.keys.signing,
    );
    expect(await refusalOf(await put(server, alex, { space, attachment: reusedId.document, record: reusedId }))).toBe(
      "bad-request",
    );

    expect(await refusalOf(await put(server, alex, await sealUpload(alex, space, key, payload, { read: 3 })))).toBe(
      "bad-request",
    );

    const [count] = await sql<{ n: number }[]>`select count(*)::int as n from attachments`;
    expect(count?.n).toBe(1);
    expect(await filesUnder(server.attachmentsDir)).toEqual([join(server.attachmentsDir, space, upload.attachment)]);

    const conflicting = await sealAttachment(
      { space, document: upload.attachment, id: upload.record.id, key: 1, author: alex.id, read: 999 },
      { name: "other.bin", mime: "application/octet-stream", data: Uint8Array.of(9, 9) },
      key,
      alex.keys.signing,
    );
    expect((await put(server, alex, { space, attachment: upload.attachment, record: conflicting })).status).toBe(400);

    const upper = await sealUpload(alex, space, key, {
      name: "u.bin",
      mime: "application/octet-stream",
      data: Uint8Array.of(2),
    });
    const upperRes = await put(server, alex, upper, { contentType: "Application/Octet-Stream; charset=binary" });
    expect(upperRes.status).toBe(200);

    const bogus = await sealUpload(alex, space, key, {
      name: "b.bin",
      mime: "application/octet-stream",
      data: Uint8Array.of(3),
    });
    const bogusRes = await put(server, alex, bogus, { contentType: "application/octet-stream-bogus" });
    expect(bogusRes.status).toBe(400);
  });

  test("numbers concurrent uploads gaplessly under the Space lock (N15, atOnce)", async ({ server }) => {
    const alex = await setupUser(server);
    const { space, key } = await createSpace(server, alex);
    const uploads = await Promise.all(
      [1, 2, 3].map((n) => sealUpload(alex, space, key, { name: `${n}`, mime: "text/plain", data: Uint8Array.of(n) })),
    );
    const responses = await server.atOnce(
      "spaces",
      uploads.map((upload) => () => put(server, alex, upload)),
    );
    const numbers = await Promise.all(
      responses.map(async (res) => parseAttachmentUploadAnswer(await res.json())?.number),
    );
    expect(numbers.toSorted()).toEqual([2, 3, 4]);
    expect(await filesUnder(join(server.attachmentsDir, space))).toHaveLength(3);
  });

  test("removes bytes it placed when a database write fails after placing them", async ({ server, sql }) => {
    const alex = await setupUser(server);
    const { space, key } = await createSpace(server, alex);
    const upload = await sealUpload(alex, space, key, { name: "a", mime: "b", data: Uint8Array.of(1) });
    await sql`alter table attachments add constraint refuse_everything check (size < 0) not valid`;

    expect((await put(server, alex, upload)).status).toBe(500);
    expect(await filesUnder(server.attachmentsDir)).toEqual([]);
    const [log] = await sql<{ latest: string }[]>`select latest from spaces where id = ${space}`;
    expect(log?.latest).toBe("1");
  });

  test("refuses one of two concurrent records reusing an ID across Spaces (N14, atOnce)", async ({ server }) => {
    const alex = await setupUser(server);
    const first = await createSpace(server, alex);
    const second = await createSpace(server, alex);
    const upload = await sealUpload(alex, first.space, first.key, { name: "a", mime: "b", data: Uint8Array.of(1) });
    const change = await sealRecord(
      {
        space: second.space,
        kind: "change",
        document: randomUUID(),
        id: upload.record.id,
        key: 1,
        author: alex.id,
        read: 1,
      },
      Uint8Array.of(1),
      second.key,
      alex.keys.signing,
    );
    const [uploaded, posted] = await server.atOnce("spaces", [
      () => put(server, alex, upload),
      () =>
        server.request(`/spaces/${second.space}/records`, {
          method: "POST",
          token: alex.token,
          body: { records: [recordToWire(change)] },
        }),
    ]);
    if (!uploaded || !posted) throw new Error("Expected both responses");
    expect([uploaded.status, posted.status].toSorted()).toEqual([200, 400]);
    const loser = uploaded.status === 400 ? uploaded : posted;
    expect(await refusalOf(loser)).toBe("bad-request");
    const placed = uploaded.status === 200 ? [join(server.attachmentsDir, first.space, upload.attachment)] : [];
    expect(await filesUnder(server.attachmentsDir)).toEqual(placed);
  });

  test("answers 404 for a committed Attachment whose bytes are missing from the volume (F5)", async ({ server }) => {
    const alex = await setupUser(server);
    const { space, key } = await createSpace(server, alex);
    const upload = await sealUpload(alex, space, key, { name: "a", mime: "b", data: Uint8Array.of(1) });
    expect((await put(server, alex, upload)).status).toBe(200);
    await rm(join(server.attachmentsDir, space, upload.attachment));

    expect((await download(server, alex, upload)).status).toBe(404);
  });

  test("abandons an upload that stops sending bytes, leaving no temporary file", async ({ server }) => {
    const dir = join(server.attachmentsDir, "idle");
    const volume = createDiskAttachmentVolume(dir, 50);
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(1, 2, 3));
      },
    });

    expect(await volume.stageUpload(stalled, 1024, async () => {})).toEqual({ kind: "timed-out" });
    expect(await filesUnder(dir)).toEqual([]);
  });
});

describe("orphan sweeping (F6)", () => {
  test("removes stale temporary files and uncommitted files while keeping committed and fresh ones", async ({
    server,
    sql,
  }) => {
    const alex = await setupUser(server);
    const { space, key } = await createSpace(server, alex);
    const committed = await sealUpload(alex, space, key, { name: "a", mime: "b", data: Uint8Array.of(1) });
    expect((await put(server, alex, committed)).status).toBe(200);

    const dir = server.attachmentsDir;
    const staleTmp = join(dir, ".tmp", randomUUID());
    const freshTmp = join(dir, ".tmp", randomUUID());
    const staleOrphan = join(dir, space, randomUUID());
    const freshOrphan = join(dir, space, randomUUID());
    const goneSpace = join(dir, randomUUID());
    const goneSpaceFile = join(goneSpace, randomUUID());
    await mkdir(join(dir, ".tmp"), { recursive: true });
    await mkdir(goneSpace);
    for (const path of [staleTmp, freshTmp, staleOrphan, freshOrphan, goneSpaceFile]) {
      await writeFile(path, Uint8Array.of(1));
    }
    const old = new Date(Date.now() - 10 * 60 * 1000);
    const committedPath = join(dir, space, committed.attachment);
    for (const path of [staleTmp, staleOrphan, goneSpaceFile, committedPath]) await utimes(path, old, old);

    expect(await sweepAttachments(sql, server.attachments, new Date())).toEqual({ tmpRemoved: 1, filesRemoved: 2 });
    expect((await filesUnder(dir)).toSorted()).toEqual([committedPath, freshOrphan, freshTmp].toSorted());
    expect((await stat(committedPath)).size).toBe(committed.record.sealed.length);
    expect((await download(server, alex, committed)).status).toBe(200);
  });

  test("keeps a file an upload commits after the sweep found no row for it (atOnce)", async ({ server, sql }) => {
    const alex = await setupUser(server);
    const { space, key } = await createSpace(server, alex);
    const upload = await sealUpload(alex, space, key, { name: "a", mime: "b", data: Uint8Array.of(1, 2, 3) });
    const path = join(server.attachmentsDir, space, upload.attachment);
    await mkdir(join(server.attachmentsDir, space), { recursive: true });
    await writeFile(path, Uint8Array.of(9));
    const old = new Date(Date.now() - 10 * 60 * 1000);
    await utimes(path, old, old);

    // Both block on `attachments`: the upload while holding the Space lock, the sweep before looking for rows.
    // Released, the sweep finds no row and waits on the Space lock until the upload commits, testing its recheck.
    const [uploaded, swept] = await server.atOnce<Response | { tmpRemoved: number; filesRemoved: number }>(
      "attachments",
      [() => put(server, alex, upload), () => sweepAttachments(sql, server.attachments, new Date())],
    );

    expect(uploaded instanceof Response && uploaded.status).toBe(200);
    expect(swept).toEqual({ tmpRemoved: 0, filesRemoved: 0 });
    const downloaded = await download(server, alex, upload);
    expect(downloaded.status).toBe(200);
    expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(upload.record.sealed);
  });

  test("keeps an in-flight upload's temporary file past the grace period until it is discarded", async ({
    server,
    sql,
  }) => {
    const tmpDir = join(server.attachmentsDir, ".tmp");
    let send: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        send = controller;
        controller.enqueue(Uint8Array.of(1));
      },
    });
    let releaseUse: (() => void) | undefined;
    let enteredUse: (() => void) | undefined;
    const insideUse = new Promise<void>((resolve) => {
      enteredUse = resolve;
    });
    const staging = server.attachments.stageUpload(body, 1024, async () => {
      enteredUse?.();
      await new Promise<void>((resolve) => {
        releaseUse = resolve;
      });
    });
    const deadline = Date.now() + 5_000;
    while ((await filesUnder(tmpDir).catch(() => [])).length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const [tempPath] = await filesUnder(tmpDir);
    if (tempPath === undefined) throw new Error("Expected a temporary file");
    const old = new Date(Date.now() - 10 * 60 * 1000);
    const sweepAged = async () => {
      await utimes(tempPath, old, old);
      return sweepAttachments(sql, server.attachments, new Date());
    };

    expect(await sweepAged()).toEqual({ tmpRemoved: 0, filesRemoved: 0 });
    send?.close();
    await insideUse;
    expect(await sweepAged()).toEqual({ tmpRemoved: 0, filesRemoved: 0 });
    expect(await filesUnder(tmpDir)).toEqual([tempPath]);

    releaseUse?.();
    expect(await staging).toEqual({ kind: "used", value: undefined });
    expect(await filesUnder(tmpDir)).toEqual([]);
  });
});

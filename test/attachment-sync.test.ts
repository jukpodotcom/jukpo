import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  encodeBase64,
  exportUserKeys,
  newUserKeys,
  parseSessionAnswer,
  type NewUserBody,
  type UserKeys,
} from "@jukpo/core";
import { attachmentBlockTypes, emptyNoteState, NoteDoc } from "@jukpo/core/note-doc";
import { describe, expect } from "vitest";
import type { AttachmentSummary, NewAttachment } from "../app/src/bridge";
import { createMemoryAttachmentStore } from "../app/src/client/memory-attachment-store";
import type { AttachmentStore, HttpClient } from "../app/src/client/ports";
import { createSessionVault } from "../app/src/client/sessions";
import { openStore, type Store } from "../app/src/client/store";
import { createSyncEngine, type SyncEngine } from "../app/src/client/sync";
import { createWorkspaceClient, type WorkspaceClient } from "../app/src/client/workspace-client";
import { createDesktopSqlDriver } from "../app/src/desktop/sql-driver";
import { test, type TestServer } from "../server/src/test-app";

type ServerUser = { userId: string; username: string; token: string; keys: UserKeys };

type Device = {
  store: Store;
  files: AttachmentStore;
  sync: SyncEngine;
  workspace: WorkspaceClient;
  accountId: string;
  spaceId: string;
  stop: () => Promise<void>;
};

const origin = "https://notes.example";

function fetchToServer(server: TestServer): HttpClient {
  return async (url, init) => {
    const parsed = new URL(url);
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const path = `${parsed.pathname}${parsed.search}`;
    const method = init.method ?? "GET";
    if (init.body instanceof Uint8Array) {
      return server.request(path, { method, headers, rawBody: Uint8Array.from(init.body), protocol: null });
    }
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    return server.request(path, { method, headers, body, protocol: null });
  };
}

const isAttachmentRequest = (url: string, method: string | undefined, wanted: string): boolean =>
  (method ?? "GET") === wanted && new URL(url).pathname.includes("/attachments/");

async function setUpUser(server: TestServer): Promise<ServerUser> {
  const keys = await newUserKeys();
  const user: NewUserBody = {
    username: "alex",
    displayName: "Alex",
    salt: encodeBase64(randomBytes(16)),
    proof: encodeBase64(randomBytes(32)),
    wrappedKeys: encodeBase64(randomBytes(105)),
    recoveryProof: encodeBase64(randomBytes(32)),
    recoveryWrappedKeys: encodeBase64(randomBytes(105)),
    encryptionKey: encodeBase64(keys.encryption.publicKey),
    signingKey: encodeBase64(keys.signing.publicKey),
  };
  const res = await server.request("/setup", {
    method: "POST",
    body: { setupCode: (await server.setupCode()) ?? "", serverName: "The House", ...user },
  });
  const session = parseSessionAnswer(await res.json());
  if (!session) throw new Error("Expected a setup session");
  return { userId: session.userId, username: "alex", token: session.token, keys };
}

type DeviceOptions = {
  onError?: (error: unknown) => void;
  wrapFiles?: (files: AttachmentStore) => AttachmentStore;
};

/** A signed-in Device running the real workspace client and sync engine over its own SQLite and file store. */
async function createDevice(user: ServerUser, fetch: HttpClient, options: DeviceOptions = {}): Promise<Device> {
  const store = await openStore(createDesktopSqlDriver(":memory:"));
  const files = (options.wrapFiles ?? ((plain) => plain))(createMemoryAttachmentStore());
  let saved: string | undefined;
  const vault = createSessionVault({
    read: async () => saved,
    write: async (value) => {
      saved = value;
    },
  });
  await vault.keep({
    origin,
    serverName: "The House",
    username: user.username,
    displayName: "Alex",
    role: "admin",
    token: user.token,
    userId: user.userId,
    keys: encodeBase64(await exportUserKeys(user.keys)),
    salt: "",
    wrappedKeys: "",
  });
  const sync = createSyncEngine({
    store,
    attachments: files,
    fetch,
    onError: (_accountId, error) => options.onError?.(error),
  });
  const workspace = createWorkspaceClient({ store, attachments: files, vault, sync, emitEvent: () => {} });
  const [entry] = await workspace.bridge.spaces.catalog();
  if (!entry) throw new Error("Expected the signed-in Account");
  let spaceId = "";
  await waitFor(async () => {
    spaceId = (await store.spaces.listForAccount(entry.accountId))[0]?.id ?? "";
    return spaceId !== "";
  });
  return {
    store,
    files,
    sync,
    workspace,
    accountId: entry.accountId,
    spaceId,
    stop: async () => {
      await workspace.close();
      await store.close();
    },
  };
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(20);
  }
  throw new Error("Timed out waiting for sync condition.");
}

/** Resolves with `promise`, or rejects as soon as `signal` aborts, the way `fetch` does. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal | null | undefined): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    promise.then(resolve, reject);
  });
}

/** Adds `file` to the Note and saves a body showing it, as the editor does once the file's Block lands. */
async function attach(device: Device, noteId: string, file: NewAttachment): Promise<AttachmentSummary> {
  const { workspace, accountId, spaceId } = device;
  const added = await workspace.attachments.add(accountId, spaceId, noteId, file);
  const doc = new NoteDoc((await workspace.bridge.notes.load(spaceId, noteId))?.state ?? emptyNoteState);
  let update: Uint8Array = new Uint8Array();
  doc.onEdit((edit) => {
    update = edit;
  });
  doc.blocks = [...doc.blocks, { type: attachmentBlockTypes.image, attrs: { attachment: added.id } }];
  doc.destroy();
  await workspace.bridge.notes.saveUpdate(accountId, spaceId, noteId, update);
  return added;
}

const photo = () => ({ name: "beach 🌅.png", mime: "image/png", data: new Uint8Array(randomBytes(300_000)) });

describe("Attachment sync against a real Server", () => {
  test("uploads through the file lane without holding up Note sync, then downloads lazily (F1, F4, F5)", async ({
    server,
  }) => {
    const user = await setUpUser(server);
    const toServer = fetchToServer(server);
    const uploadGate = Promise.withResolvers<void>();
    let uploadsStarted = 0;
    const laptop = await createDevice(user, async (url, init) => {
      if (isAttachmentRequest(url, init.method, "PUT")) {
        uploadsStarted++;
        await uploadGate.promise;
      }
      return toServer(url, init);
    });
    let downloads = 0;
    const phone = await createDevice(user, async (url, init) => {
      if (isAttachmentRequest(url, init.method, "GET")) downloads++;
      return toServer(url, init);
    });
    try {
      const { spaceId, accountId } = laptop;
      expect(phone.spaceId).toBe(spaceId);
      const note = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Trip");
      const file = photo();
      const added = await attach(laptop, note.id, file);
      expect(added).toMatchObject({ spaceId, name: file.name, mime: "image/png", size: 300_000 });
      expect(added.state).toBe("pending-upload");
      expect(await laptop.store.attachments.refCount(spaceId, added.id)).toBe(1);
      await waitFor(async () => uploadsStarted === 1);

      // The upload is stuck, yet Note text still reaches the phone.
      const later = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Written while uploading");
      await waitFor(async () => (await phone.store.notes.get(spaceId, later.id))?.title === "Written while uploading");
      expect(await phone.store.attachments.get(spaceId, added.id)).toBeUndefined();

      uploadGate.resolve();
      await waitFor(async () => (await laptop.workspace.attachments.get(spaceId, added.id))?.state === "ready");

      // The phone learns of the Attachment from the log as a stub, without its bytes.
      await waitFor(async () => (await phone.store.attachments.get(spaceId, added.id)) !== undefined);
      expect(await phone.workspace.attachments.get(spaceId, added.id)).toEqual({
        spaceId,
        id: added.id,
        name: null,
        mime: null,
        size: null,
        state: "remote",
      });
      expect(await phone.files.has(spaceId, added.id)).toBe(false);
      expect(downloads).toBe(0);

      // Two viewers asking at once share one download; later reads come from the phone's own copy.
      const [first, second] = await Promise.all([
        phone.workspace.attachments.read(spaceId, added.id),
        phone.workspace.attachments.read(spaceId, added.id),
      ]);
      expect(first).toEqual({ spaceId, id: added.id, ...file });
      expect(second).toEqual(first);
      expect(await phone.workspace.attachments.read(spaceId, added.id)).toEqual(first);
      expect(downloads).toBe(1);
      expect(await phone.workspace.attachments.get(spaceId, added.id)).toMatchObject({
        name: file.name,
        mime: "image/png",
        size: 300_000,
        state: "ready",
      });
    } finally {
      uploadGate.resolve();
      await Promise.all([laptop.stop(), phone.stop()]);
    }
  });

  test("never uploads a file no saved body shows, as when its Note closed before the Block landed", async ({
    server,
  }) => {
    const user = await setUpUser(server);
    const toServer = fetchToServer(server);
    let puts = 0;
    const laptop = await createDevice(user, async (url, init) => {
      if (isAttachmentRequest(url, init.method, "PUT")) puts++;
      return toServer(url, init);
    });
    try {
      const { spaceId, accountId } = laptop;
      const note = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Closed early");
      const abandoned = await laptop.workspace.attachments.add(accountId, spaceId, note.id, photo());
      await laptop.sync.syncNow(accountId);
      expect(await laptop.store.attachments.refCount(spaceId, abandoned.id)).toBe(0);

      // The upload run that the next shown file starts takes every eligible file, oldest first.
      const shown = await attach(laptop, note.id, photo());
      await waitFor(async () => (await laptop.store.attachments.get(spaceId, shown.id))?.state === "ready");
      expect(puts).toBe(1);
      expect((await laptop.store.attachments.get(spaceId, abandoned.id))?.state).toBe("pending-upload");
    } finally {
      await laptop.stop();
    }
  });

  test("refuses tampered Attachment bytes from the Server and keeps none of them (E8)", async ({ server }) => {
    const user = await setUpUser(server);
    const toServer = fetchToServer(server);
    const laptop = await createDevice(user, toServer);
    const phone = await createDevice(user, async (url, init) => {
      const res = await toServer(url, init);
      if (!isAttachmentRequest(url, init.method, "GET") || !res.ok) return res;
      const body = new Uint8Array(await res.arrayBuffer());
      body.set([(body.at(-1) ?? 0) ^ 0xff], body.length - 1);
      return new Response(body, { status: res.status, headers: res.headers });
    });
    try {
      const { spaceId, accountId } = laptop;
      const note = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Receipts");
      const added = await attach(laptop, note.id, photo());
      await waitFor(async () => (await phone.store.attachments.get(spaceId, added.id))?.state === "remote");

      expect(await phone.sync.downloadAttachment(phone.accountId, spaceId, added.id)).toEqual({
        ok: false,
        status: 502,
        rejected: "bad-signature",
      });
      await expect(phone.workspace.attachments.read(spaceId, added.id)).rejects.toThrow("failed verification");
      expect(await phone.files.has(spaceId, added.id)).toBe(false);
      expect((await phone.store.attachments.get(spaceId, added.id))?.state).toBe("remote");
    } finally {
      await Promise.all([laptop.stop(), phone.stop()]);
    }
  });

  test("pulls the Space and retries when the Server answers old-key, up to three times (N12)", async ({ server }) => {
    const user = await setUpUser(server);
    const toServer = fetchToServer(server);
    const requests: string[] = [];
    let refuseOldKey = 1;
    const laptop = await createDevice(user, async (url, init) => {
      const { pathname } = new URL(url);
      if (isAttachmentRequest(url, init.method, "PUT")) {
        requests.push("PUT attachment");
        if (refuseOldKey-- > 0) {
          return Response.json({ error: "old-key", message: "Space key changed." }, { status: 409 });
        }
      } else if (pathname.endsWith("/records") || pathname.includes("/records?")) {
        requests.push(`${init.method ?? "GET"} records`);
      }
      return toServer(url, init);
    });
    try {
      const { spaceId, accountId } = laptop;
      const note = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Keys");
      requests.length = 0;
      const once = await attach(laptop, note.id, photo());
      await waitFor(async () => (await laptop.store.attachments.get(spaceId, once.id))?.state === "ready");
      const puts = requests.filter((request) => request === "PUT attachment");
      expect(puts).toHaveLength(2);
      const firstPut = requests.indexOf("PUT attachment");
      expect(requests.slice(firstPut + 1, requests.lastIndexOf("PUT attachment"))).toContain("GET records");

      // A fourth old-key in a row is reported rather than retried forever.
      refuseOldKey = 4;
      requests.length = 0;
      const stuck = await attach(laptop, note.id, photo());
      await waitFor(async () => requests.filter((request) => request === "PUT attachment").length === 4);
      await sleep(100);
      expect(requests.filter((request) => request === "PUT attachment")).toHaveLength(4);
      expect((await laptop.store.attachments.get(spaceId, stuck.id))?.state).toBe("pending-upload");
    } finally {
      await laptop.stop();
    }
  });

  test("finishes an upload whose answer was lost by finding it in the Space log (F3)", async ({ server }) => {
    const user = await setUpUser(server);
    const toServer = fetchToServer(server);
    let loseAnswers = 1;
    let puts = 0;
    const laptop = await createDevice(user, async (url, init) => {
      const res = await toServer(url, init);
      if (isAttachmentRequest(url, init.method, "PUT")) {
        puts++;
        if (loseAnswers-- > 0) throw new TypeError("fetch failed");
      }
      return res;
    });
    const phone = await createDevice(user, toServer);
    try {
      const { spaceId, accountId } = laptop;
      const note = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Flaky");
      const added = await attach(laptop, note.id, photo());
      await waitFor(async () => (await laptop.store.attachments.get(spaceId, added.id))?.state === "ready");
      expect(puts).toBe(1);

      await phone.sync.syncNow(phone.accountId);
      const pulled = await phone.workspace.attachments.read(spaceId, added.id);
      expect(pulled.data).toHaveLength(300_000);
      const laptopRow = await laptop.store.attachments.get(spaceId, added.id);
      const phoneRow = await phone.store.attachments.get(spaceId, added.id);
      expect(phoneRow?.recordNumber).toBe(laptopRow?.recordNumber);
    } finally {
      await Promise.all([laptop.stop(), phone.stop()]);
    }
  });

  test("refuses Attachments over 50 MB and attachments from Accounts without the Space", async ({ server }) => {
    const user = await setUpUser(server);
    const laptop = await createDevice(user, fetchToServer(server));
    try {
      const { spaceId, accountId } = laptop;
      const note = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Big");
      const huge = { name: "huge.bin", mime: "application/octet-stream", data: new Uint8Array(50 * 1024 * 1024) };
      await expect(laptop.workspace.attachments.add(accountId, spaceId, note.id, huge)).rejects.toThrow(RangeError);
      await expect(laptop.workspace.attachments.add("someone-else", spaceId, note.id, photo())).rejects.toThrow(
        "not signed in",
      );
      await expect(laptop.workspace.attachments.add(accountId, spaceId, crypto.randomUUID(), photo())).rejects.toThrow(
        "no longer exists",
      );
      await expect(laptop.workspace.attachments.read(crypto.randomUUID(), crypto.randomUUID())).rejects.toThrow(
        "does not have access",
      );
      expect(await laptop.store.attachments.listPendingUploads(laptop.accountId, spaceId)).toEqual([]);
    } finally {
      await laptop.stop();
    }
  });

  test("keeps uploading the Space's queue after one upload's answer is lost (F3)", async ({ server }) => {
    const user = await setUpUser(server);
    const toServer = fetchToServer(server);
    const firstPut = Promise.withResolvers<void>();
    let puts = 0;
    const errors: unknown[] = [];
    const laptop = await createDevice(
      user,
      async (url, init) => {
        if (!isAttachmentRequest(url, init.method, "PUT") || ++puts > 1) return toServer(url, init);
        await firstPut.promise;
        await toServer(url, init);
        throw new TypeError("fetch failed");
      },
      { onError: (error) => errors.push(error) },
    );
    try {
      const { spaceId, accountId } = laptop;
      const note = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Queue");
      const lost = await attach(laptop, note.id, photo());
      await waitFor(async () => puts === 1);
      const queued = await attach(laptop, note.id, photo());
      firstPut.resolve();

      await waitFor(async () => (await laptop.store.attachments.get(spaceId, queued.id))?.state === "ready");
      expect((await laptop.store.attachments.get(spaceId, lost.id))?.state).toBe("ready");
      expect(puts).toBe(2);
      expect(errors).toEqual([]);
    } finally {
      firstPut.resolve();
      await laptop.stop();
    }
  });

  test.for([
    ["too-large", 413],
    ["bad-request", 400],
  ] as const)(
    "skips an Attachment the Server refuses with %s and uploads the ones behind it",
    async ([refusal, status], { server }) => {
      const user = await setUpUser(server);
      const toServer = fetchToServer(server);
      const firstPut = Promise.withResolvers<void>();
      let puts = 0;
      const errors: unknown[] = [];
      const laptop = await createDevice(
        user,
        async (url, init) => {
          if (!isAttachmentRequest(url, init.method, "PUT") || ++puts > 1) return toServer(url, init);
          await firstPut.promise;
          return Response.json({ error: refusal, message: "Refused." }, { status });
        },
        { onError: (error) => errors.push(error) },
      );
      try {
        const { spaceId, accountId } = laptop;
        const note = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Mixed");
        const refused = await attach(laptop, note.id, photo());
        await waitFor(async () => puts === 1);
        const valid = await attach(laptop, note.id, photo());
        firstPut.resolve();

        await waitFor(async () => (await laptop.store.attachments.get(spaceId, valid.id))?.state === "ready");
        expect((await laptop.store.attachments.get(spaceId, refused.id))?.state).toBe("pending-upload");
        expect(errors).toHaveLength(1);
        expect(String(errors[0])).toContain(refusal);
      } finally {
        firstPut.resolve();
        await laptop.stop();
      }
    },
  );

  test("a download stopped mid-write leaves the store alone and never reports success", async ({ server }) => {
    const user = await setUpUser(server);
    const toServer = fetchToServer(server);
    const writeStarted = Promise.withResolvers<void>();
    const finishWrite = Promise.withResolvers<void>();
    let holdWrites = false;
    const laptop = await createDevice(user, toServer);
    const phone = await createDevice(user, toServer, {
      wrapFiles: (files) => ({
        ...files,
        async write(spaceId, attachmentId, bytes) {
          if (holdWrites) {
            writeStarted.resolve();
            await finishWrite.promise;
          }
          await files.write(spaceId, attachmentId, bytes);
        },
      }),
    });
    try {
      const { spaceId, accountId } = laptop;
      const note = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Stopped");
      const added = await attach(laptop, note.id, photo());
      await waitFor(async () => (await phone.store.attachments.get(spaceId, added.id))?.state === "remote");

      holdWrites = true;
      const downloading = phone.sync.downloadAttachment(phone.accountId, spaceId, added.id);
      await writeStarted.promise;
      phone.sync.stop(phone.accountId);
      finishWrite.resolve();

      expect(await downloading).toEqual({ ok: false, status: 0 });
      expect((await phone.store.attachments.get(spaceId, added.id))?.state).toBe("remote");
    } finally {
      finishWrite.resolve();
      await Promise.all([laptop.stop(), phone.stop()]);
    }
  });

  test("stopping an Account aborts its upload, so following it again never sends two PUTs at once", async ({
    server,
  }) => {
    const user = await setUpUser(server);
    const toServer = fetchToServer(server);
    const release = Promise.withResolvers<void>();
    const signals: (AbortSignal | null | undefined)[] = [];
    let active = 0;
    let mostActive = 0;
    const laptop = await createDevice(user, async (url, init) => {
      if (!isAttachmentRequest(url, init.method, "PUT")) return toServer(url, init);
      signals.push(init.signal);
      mostActive = Math.max(mostActive, ++active);
      try {
        await abortable(release.promise, init.signal);
        return await toServer(url, init);
      } finally {
        active--;
      }
    });
    try {
      const { spaceId, accountId } = laptop;
      const note = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Again");
      const added = await attach(laptop, note.id, photo());
      await waitFor(async () => signals.length === 1);

      laptop.workspace.stopAccount(origin, user.username);
      await laptop.workspace.bridge.spaces.catalog();
      await waitFor(async () => signals.length === 2);
      release.resolve();

      await waitFor(async () => (await laptop.store.attachments.get(spaceId, added.id))?.state === "ready");
      expect(signals[0]?.aborted).toBe(true);
      expect(mostActive).toBe(1);
    } finally {
      release.resolve();
      await laptop.stop();
    }
  });

  test("refuses to hand over bytes when the Account signs out while they are read", async ({ server }) => {
    const user = await setUpUser(server);
    const readStarted = Promise.withResolvers<void>();
    const finishRead = Promise.withResolvers<void>();
    let holdReads = false;
    const laptop = await createDevice(user, fetchToServer(server), {
      wrapFiles: (files) => ({
        ...files,
        async read(spaceId, attachmentId) {
          if (holdReads) {
            readStarted.resolve();
            await finishRead.promise;
          }
          return files.read(spaceId, attachmentId);
        },
      }),
    });
    try {
      const { spaceId, accountId } = laptop;
      const note = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Private");
      const added = await attach(laptop, note.id, photo());
      await waitFor(async () => (await laptop.store.attachments.get(spaceId, added.id))?.state === "ready");

      holdReads = true;
      const reading = laptop.workspace.attachments.read(spaceId, added.id);
      await readStarted.promise;
      laptop.workspace.stopAccount(origin, user.username);
      finishRead.resolve();

      await expect(reading).rejects.toThrow("does not have access");
    } finally {
      finishRead.resolve();
      await laptop.stop();
    }
  });

  test("flushes in-flight Attachment uploads before permanent erase so bytes do not linger", async ({ server }) => {
    const user = await setUpUser(server);
    const toServer = fetchToServer(server);
    const putStarted = Promise.withResolvers<void>();
    const releasePut = Promise.withResolvers<void>();
    const laptop = await createDevice(user, async (url, init) => {
      if (isAttachmentRequest(url, init.method, "PUT")) {
        putStarted.resolve();
        await releasePut.promise;
      }
      return toServer(url, init);
    });
    try {
      const { spaceId, accountId } = laptop;
      const note = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Ephemeral");
      const added = await attach(laptop, note.id, photo());
      await putStarted.promise;

      await laptop.workspace.bridge.trash.add(accountId, spaceId, { kind: "note", id: note.id });
      const erasing = laptop.workspace.bridge.trash.erase(accountId, spaceId, { kind: "note", id: note.id });
      releasePut.resolve();
      await erasing;

      expect(await laptop.store.attachments.get(spaceId, added.id)).toBeUndefined();
      const getRes = await server.request(`/spaces/${spaceId}/attachments/${added.id}`, { token: user.token });
      expect(getRes.status).toBe(404);
    } finally {
      releasePut.resolve();
      await laptop.stop();
    }
  });

  test("pushes remaining outbox edits after a 410 erased refusal without stalling", async ({ server }) => {
    const user = await setUpUser(server);
    const toServer = fetchToServer(server);
    let holdPhonePush = false;
    const releasePush = Promise.withResolvers<void>();
    const laptop = await createDevice(user, toServer);
    const phone = await createDevice(user, async (url, init) => {
      if (holdPhonePush && init.method === "POST" && new URL(url).pathname.endsWith("/records")) {
        await releasePush.promise;
      }
      return toServer(url, init);
    });
    try {
      const { spaceId, accountId } = laptop;
      const doomed = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Doomed");
      const keeper = await laptop.workspace.bridge.notes.create(accountId, spaceId, null, "Keeper");
      await laptop.workspace.bridge.trash.add(accountId, spaceId, { kind: "note", id: doomed.id });
      await waitFor(async () => (await phone.store.notes.get(spaceId, keeper.id)) !== undefined);
      await waitFor(async () => (await phone.store.notes.get(spaceId, doomed.id))?.deletedAt !== null);

      const retitle = async (noteId: string, title: string): Promise<void> => {
        const doc = new NoteDoc((await phone.workspace.bridge.notes.load(spaceId, noteId))?.state ?? emptyNoteState);
        let update: Uint8Array = new Uint8Array();
        doc.onEdit((edit) => {
          update = edit;
        });
        doc.title = title;
        doc.destroy();
        await phone.workspace.bridge.notes.saveUpdate(phone.accountId, spaceId, noteId, update);
      };

      holdPhonePush = true;
      await retitle(doomed.id, "Too late");
      await retitle(keeper.id, "Keeper updated");
      await laptop.workspace.bridge.trash.erase(accountId, spaceId, { kind: "note", id: doomed.id });
      holdPhonePush = false;
      releasePush.resolve();

      await waitFor(async () => (await laptop.store.notes.get(spaceId, keeper.id))?.title === "Keeper updated");
      expect(await phone.store.outbox.listPending(phone.accountId, spaceId)).toEqual([]);
    } finally {
      releasePush.resolve();
      await Promise.all([laptop.stop(), phone.stop()]);
    }
  });
});

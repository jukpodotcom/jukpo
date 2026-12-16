import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  PROTOCOL_HEADER,
  PROTOCOL_VERSION,
  encodeBase64,
  newUserKeys,
  parseCreatedInviteAnswer,
  parseLoginAnswer,
  parseSessionAnswer,
  parseSpaceEvent,
  type NewUserBody,
  type SpaceKey,
  type UserKeys,
} from "@jukpo/core";
import { entryToWire, writeOpenEntry } from "@jukpo/core/membership";
import { nameDocument, recordToWire, sealRecord, type WireRecord } from "@jukpo/core/record";
import { build } from "esbuild";
import { describe, expect, vi } from "vitest";
import { test, type TestServer } from "./test-app";
import { sweepExpired } from "./sweeper";
import * as members from "./test-members";

const leaseMs = 7 * 24 * 60 * 60 * 1000;

type TestUser = {
  id: string;
  username: string;
  token: string;
  proof: string;
  keys: UserKeys;
};

type EventStream = {
  next: () => Promise<string | undefined>;
  close: () => Promise<void>;
};

function userBody(username: string, keys: UserKeys, proof: string): NewUserBody {
  return {
    username,
    displayName: username,
    salt: encodeBase64(randomBytes(16)),
    proof,
    wrappedKeys: encodeBase64(randomBytes(105)),
    recoveryProof: encodeBase64(randomBytes(32)),
    recoveryWrappedKeys: encodeBase64(randomBytes(105)),
    encryptionKey: encodeBase64(keys.encryption.publicKey),
    signingKey: encodeBase64(keys.signing.publicKey),
  };
}

async function setupUser(server: TestServer, username = "alex"): Promise<TestUser> {
  const keys = await newUserKeys();
  const proof = encodeBase64(randomBytes(32));
  const code = (await server.setupCode()) ?? "";
  const res = await server.request("/setup", {
    method: "POST",
    body: { setupCode: code, serverName: "The House", ...userBody(username, keys, proof) },
  });
  expect(res.status).toBe(200);
  const session = parseSessionAnswer(await res.json());
  if (!session) throw new Error("Expected setup session");
  return { id: session.userId, username, token: session.token, proof, keys };
}

async function joinUser(server: TestServer, admin: TestUser, username: string): Promise<TestUser> {
  const inviteRes = await server.request("/invites", { method: "POST", token: admin.token });
  expect(inviteRes.status).toBe(200);
  const invite = parseCreatedInviteAnswer(await inviteRes.json());
  if (!invite) throw new Error("Expected invite");
  const keys = await newUserKeys();
  const proof = encodeBase64(randomBytes(32));
  const joinRes = await server.request("/join", {
    method: "POST",
    body: { token: invite.token, ...userBody(username, keys, proof) },
  });
  expect(joinRes.status).toBe(200);
  const session = parseSessionAnswer(await joinRes.json());
  if (!session) throw new Error("Expected join session");
  return { id: session.userId, username, token: session.token, proof, keys };
}

async function openEvents(server: TestServer, token: string): Promise<EventStream> {
  const res = await server.request("/events", { token });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("application/x-ndjson");
  return linesOf(res);
}

function linesOf(response: Response): EventStream {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("GET /events returned no body");
  const decoder = new TextDecoder();
  let buffered = "";
  return {
    async next(): Promise<string | undefined> {
      while (!buffered.includes("\n")) {
        const { done, value } = await reader.read();
        if (done) return undefined;
        buffered += decoder.decode(value, { stream: true });
      }
      const [line = "", ...rest] = buffered.split("\n");
      buffered = rest.join("\n");
      return line;
    },
    close: () => reader.cancel(),
  };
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

async function makeChange(user: TestUser, space: string, key: SpaceKey, read = 0): Promise<WireRecord> {
  const sealed = await sealRecord(
    {
      space,
      kind: "change",
      document: randomUUID(),
      id: randomUUID(),
      key: 1,
      author: user.id,
      read,
    },
    new Uint8Array([1, 2, 3]),
    key,
    user.keys.signing,
  );
  return recordToWire(sealed);
}

describe("GET /events (N18, U20)", () => {
  test("delivers Space events only to connected Members in commit order and enforces auth boundaries", async ({
    server,
    sql,
  }) => {
    const alex = await setupUser(server, "alex");
    const sam = await joinUser(server, alex, "sam");

    // Unauthenticated, disabled, and deleted users cannot open /events.
    expect((await server.request("/events")).status).toBe(401);

    const [laptop, phone, samsPhone] = await Promise.all([
      openEvents(server, alex.token),
      openEvents(server, alex.token),
      openEvents(server, sam.token),
    ]);

    // Rolled-back POST /personal (before sam has any writable Space) must NOT emit any event.
    const badSpace = randomUUID();
    const badOpen = await writeOpenEntry(badSpace, sam);
    const badName = recordToWire(
      await sealRecord(
        { space: badSpace, kind: "change", document: nameDocument, id: randomUUID(), key: 1, author: sam.id, read: 5 },
        new Uint8Array([1]),
        badOpen.key,
        sam.keys.signing,
      ),
    );
    expect(
      (
        await server.request("/personal", {
          method: "POST",
          token: sam.token,
          body: { space: badSpace, entry: entryToWire(badOpen.entry), records: [badName] },
        })
      ).status,
    ).toBe(400);

    // An event carries the latest number when it is delivered, so each write waits for the last one's event.
    const alexEvents = async (latest: number) => {
      for (const device of [laptop, phone]) {
        expect(parseSpaceEvent(JSON.parse((await device.next()) ?? ""))).toEqual({ space: alexSpace.space, latest });
      }
    };
    const alexSpace = await createSpace(server, alex);
    await alexEvents(1);
    await server.request(`/spaces/${alexSpace.space}/records`, {
      method: "POST",
      token: alex.token,
      body: {
        records: [
          await makeChange(alex, alexSpace.space, alexSpace.key, 1),
          await makeChange(alex, alexSpace.space, alexSpace.key, 1),
        ],
      },
    });
    await alexEvents(3);
    const samSpace = await createSpace(server, sam);
    await server.request(`/spaces/${alexSpace.space}/records`, {
      method: "POST",
      token: alex.token,
      body: { records: [await makeChange(alex, alexSpace.space, alexSpace.key, 3)] },
    });
    await alexEvents(4);
    expect(parseSpaceEvent(JSON.parse((await samsPhone.next()) ?? ""))).toEqual({
      space: samSpace.space,
      latest: 1,
    });

    await Promise.all([laptop.close(), phone.close(), samsPhone.close()]);

    await sql`update users set disabled = true where id = ${sam.id}`;
    expect((await server.request("/events", { token: sam.token })).status).toBe(403);
    await sql`update users set disabled = false, deleted_at = ${server.now()} where id = ${sam.id}`;
    expect((await server.request("/events", { token: sam.token })).status).toBe(403);
  });

  test("emits a blank heartbeat line every 25 seconds", async ({ server }) => {
    const alex = await setupUser(server, "alex");
    // Prime LISTEN before faking interval timers.
    await (await openEvents(server, alex.token)).close();

    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const events = await openEvents(server, alex.token);
      vi.advanceTimersByTime(25_000);
      expect(await events.next()).toBe("");
      await events.close();
    } finally {
      vi.useRealTimers();
    }
  });

  test("disconnects only the logged-out session on POST /logout (U20)", async ({ server }) => {
    const alex = await setupUser(server, "alex");
    const secondLoginRes = await server.request("/login", {
      method: "POST",
      body: { username: alex.username, proof: alex.proof },
    });
    expect(secondLoginRes.status).toBe(200);
    const secondSession = parseLoginAnswer(await secondLoginRes.json());
    if (!secondSession) throw new Error("Expected second login session");

    const [deviceA, deviceB] = await Promise.all([
      openEvents(server, alex.token),
      openEvents(server, secondSession.token),
    ]);

    expect((await server.request("/logout", { method: "POST", token: alex.token })).status).toBe(204);
    expect(await deviceA.next()).toBeUndefined();

    // Device B remains connected and receives subsequent Space events.
    const { space } = await createSpace(server, { ...alex, token: secondSession.token });
    expect(parseSpaceEvent(JSON.parse((await deviceB.next()) ?? ""))).toEqual({ space, latest: 1 });
    await deviceB.close();
  });

  test("ignores malformed notifications without dropping streams, and ends streams on LISTEN reconnect", async ({
    server,
    sql,
  }) => {
    const alex = await setupUser(server, "alex");
    const events = await openEvents(server, alex.token);

    // Malformed notification on the channel must not disconnect healthy streams.
    await sql`select pg_notify('space_moved', 'not-json')`;
    await sql`select pg_notify('space_moved', '{"type":"space","space":"not-a-uuid"}')`;
    const first = await createSpace(server, alex);
    expect(parseSpaceEvent(JSON.parse((await events.next()) ?? ""))).toEqual({ space: first.space, latest: 1 });

    // Terminating the Postgres LISTEN backend forces reconnect and ends open streams so Devices resync.
    await sql`select pg_terminate_backend(pid) from pg_stat_activity
              where datname = current_database() and query ilike 'listen %'`;
    expect(await events.next()).toBeUndefined();

    const reconnected = await openEvents(server, alex.token);
    const second = await createSpace(server, alex);
    expect(parseSpaceEvent(JSON.parse((await reconnected.next()) ?? ""))).toEqual({ space: second.space, latest: 1 });
    await reconnected.close();
  });

  test("isolates transient database errors during delivery without disconnecting healthy streams", async ({
    server,
    connect,
  }) => {
    const alex = await setupUser(server, "alex");
    const db = connect();
    let failOnce = true;
    const loggedErrors: string[] = [];
    const flakySql = new Proxy(db, {
      apply(target, thisArg, args: [TemplateStringsArray, ...unknown[]]) {
        const query = args[0]?.join(" ") ?? "";
        if (failOnce && query.includes("from spaces s") && query.includes("members m")) {
          failOnce = false;
          return Promise.reject(new Error("transient db error"));
        }
        return Reflect.apply(target, thisArg, args);
      },
    });

    const { createApi } = await import("./api");
    const api = createApi({
      sql: flakySql,
      attachments: server.attachments,
      log: {
        info: () => {},
        warn: () => {},
        error: (event) => {
          loggedErrors.push(event);
        },
      },
    });
    const req = new Request("http://localhost/events", {
      headers: { [PROTOCOL_HEADER]: String(PROTOCOL_VERSION), authorization: `Bearer ${alex.token}` },
    });
    const res = await api.fetch(req, { incoming: { socket: { remoteAddress: "127.0.0.1" } } });
    expect(res.status).toBe(200);
    const events = linesOf(res);

    // First Space creation hits the transient DB error during fan-out, but the stream stays open.
    await createSpace(server, alex);
    // Second Space creation succeeds and delivers on the same open stream.
    const second = await createSpace(server, alex);
    expect(parseSpaceEvent(JSON.parse((await events.next()) ?? ""))).toEqual({ space: second.space, latest: 1 });
    expect(loggedErrors).toContain("event_delivery_error");
    await events.close();
  });

  test("tells a Member taken out of a Space that its membership changed, and ends a disabled User's streams", async ({
    server,
  }) => {
    const alex = await members.setupAdmin(server);
    const sam = await members.joinUser(server, alex, "sam");
    let space = await members.openTestSpace(server, alex);
    const grant = { type: "grant", member: members.memberOf(sam), role: "editor" } as const;
    space = await members.change(server, space, alex, grant);
    const events = await openEvents(server, sam.token);

    const removed = await members.change(server, space, alex, { type: "remove", user: sam.id });
    const event = { space: space.id, latest: removed.number, members: true };
    expect(parseSpaceEvent(JSON.parse((await events.next()) ?? ""))).toEqual(event);
    expect((await members.post(server, `/users/${sam.username}/disable`, alex)).status).toBe(200);
    expect(await events.next()).toBeUndefined();
  });

  test("tells a Member who leaves, those Undo lets back in, and those a lapsed hold takes from (D4, D6, A11)", async ({
    server,
    sql,
  }) => {
    const alex = await members.setupAdmin(server, "root");
    const [sam, kim, bob] = [
      await members.joinUser(server, alex, "sam"),
      await members.joinUser(server, alex, "kim"),
      await members.joinUser(server, alex, "bob"),
    ];
    let space = await members.openTestSpace(server, sam);
    for (const user of [kim, bob]) {
      space = await members.change(server, space, sam, {
        type: "grant",
        member: members.memberOf(user),
        role: "reader",
      });
    }
    const latest = 3;
    const event = { space: space.id, latest, members: true };
    const next = async (events: Awaited<ReturnType<typeof openEvents>>) =>
      parseSpaceEvent(JSON.parse((await events.next()) ?? ""));

    const bobsEvents = await openEvents(server, bob.token);
    expect((await members.post(server, `/spaces/${space.id}/leave`, bob)).status).toBe(204);
    expect(await next(bobsEvents)).toEqual(event);
    await bobsEvents.close();

    expect((await members.post(server, `/users/${sam.username}/delete`, alex)).status).toBe(200);
    const kimsEvents = await openEvents(server, kim.token);
    expect((await members.post(server, `/users/${sam.username}/restore`, alex)).status).toBe(200);
    expect(await next(kimsEvents)).toEqual(event);

    expect((await members.post(server, `/users/${sam.username}/delete`, alex)).status).toBe(200);
    expect(await next(kimsEvents)).toEqual(event);
    server.wait(leaseMs);
    await sweepExpired(sql, server.now());
    expect(await next(kimsEvents)).toEqual(event);
    await kimsEvents.close();
  });

  test("tells every Member of a deleted Space it is gone, at the number it stopped at (D1, D6)", async ({ server }) => {
    const alex = await members.setupAdmin(server);
    const sam = await members.joinUser(server, alex, "sam");
    const opened = await members.openTestSpace(server, alex);
    const grant = { type: "grant", member: members.memberOf(sam), role: "reader" } as const;
    const space = await members.change(server, opened, alex, grant);
    const events = await openEvents(server, sam.token);

    expect((await server.request(`/spaces/${space.id}`, { method: "DELETE", token: alex.token })).status).toBe(204);
    const event = { space: space.id, latest: space.number, members: true };
    expect(parseSpaceEvent(JSON.parse((await events.next()) ?? ""))).toEqual(event);
    await events.close();
  });

  test("ends a deleted User's streams and tells the Members left of the Spaces deleting them took (A8, A16)", async ({
    server,
  }) => {
    const alex = await members.setupAdmin(server);
    const sam = await members.joinUser(server, alex, "sam");
    const opened = await members.openTestSpace(server, sam);
    const grant = { type: "grant", member: members.memberOf(alex), role: "editor" } as const;
    const space = await members.change(server, opened, sam, grant);
    const [samsEvents, alexsEvents] = [await openEvents(server, sam.token), await openEvents(server, alex.token)];

    expect((await members.post(server, `/users/${sam.username}/delete`, alex)).status).toBe(200);
    const event = { space: space.id, latest: space.number, members: true };
    expect(parseSpaceEvent(JSON.parse((await alexsEvents.next()) ?? ""))).toEqual(event);
    expect(await samsEvents.next()).toBeUndefined();
    await alexsEvents.close();
  });

  test("drains open GET /events streams and exits cleanly on real-process SIGTERM", async ({ cluster }) => {
    const database = await cluster.newDatabase();
    const dir = await mkdtemp(path.join(tmpdir(), "jukpo-events-sigterm-"));
    const outfile = path.join(dir, "index.js");
    let child: ChildProcess | undefined;
    try {
      await build({
        entryPoints: [path.resolve(import.meta.dirname, "index.ts")],
        bundle: true,
        platform: "node",
        format: "esm",
        outfile,
        banner: {
          js:
            "import { createRequire as bundleCreateRequire } from 'node:module'; " +
            "const require = bundleCreateRequire(import.meta.url);",
        },
      });

      const port = await freePort();
      child = spawn(process.execPath, [outfile], {
        env: {
          ...process.env,
          HOST: "127.0.0.1",
          PORT: String(port),
          PGHOST: "127.0.0.1",
          PGPORT: String(cluster.port),
          PGUSER: cluster.user,
          PGPASSWORD: cluster.password,
          PGDATABASE: database,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });

      const setupCode = await waitForReady(child);
      const origin = `http://127.0.0.1:${port}`;
      const baseHeaders = { [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) };

      const keys = await newUserKeys();
      const proof = encodeBase64(randomBytes(32));
      const setupRes = await fetch(`${origin}/setup`, {
        method: "POST",
        headers: { ...baseHeaders, "content-type": "application/json" },
        body: JSON.stringify({ setupCode, serverName: "Drain Test", ...userBody("alex", keys, proof) }),
      });
      expect(setupRes.status).toBe(200);
      const session = parseSessionAnswer(await setupRes.json());
      if (!session) throw new Error("Expected setup session");

      const eventsRes = await fetch(`${origin}/events`, {
        headers: { ...baseHeaders, authorization: `Bearer ${session.token}` },
      });
      expect(eventsRes.status).toBe(200);
      const stream = linesOf(eventsRes);

      // Verify live event delivery over real HTTP before triggering SIGTERM.
      const space = randomUUID();
      const { entry } = await writeOpenEntry(space, { id: session.userId, username: "alex", keys });
      const putRes = await fetch(`${origin}/spaces/${space}`, {
        method: "PUT",
        headers: { ...baseHeaders, authorization: `Bearer ${session.token}`, "content-type": "application/json" },
        body: JSON.stringify({ entry: entryToWire(entry) }),
      });
      expect(putRes.status).toBe(204);
      expect(parseSpaceEvent(JSON.parse((await stream.next()) ?? ""))).toEqual({ space, latest: 1 });

      // Send SIGTERM and assert the stream closes and the process exits cleanly with code 0.
      const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
        child?.once("exit", (code, signal) => resolve({ code, signal }));
      });
      const started = performance.now();
      child.kill("SIGTERM");

      expect(await stream.next()).toBeUndefined();
      const exited = await exitPromise;
      expect(exited).toEqual({ code: 0, signal: null });
      expect(performance.now() - started).toBeLessThan(4_000);
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function waitForReady(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    let stderr = "";
    let code: string | undefined;

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Server did not become ready in time: ${stderr}`));
    }, 10_000);

    const onExit = (exitCode: number | null) => {
      cleanup();
      reject(new Error(`Server exited early (${exitCode}): ${stderr}`));
    };
    const onStderr = (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    };
    const onStdout = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        if (typeof parsed !== "object" || parsed === null) continue;
        const event = Reflect.get(parsed, "event");
        if (event === "setup_code") {
          const found = Reflect.get(parsed, "setupCode");
          if (typeof found === "string") code = found;
        }
        if (event === "server_listening") {
          cleanup();
          if (code === undefined) reject(new Error("Server listening without setup_code"));
          else resolve(code);
          return;
        }
      }
    };
    const cleanup = () => {
      clearTimeout(timer);
      child.off("exit", onExit);
      child.stderr?.off("data", onStderr);
      child.stdout?.off("data", onStdout);
    };

    child.once("exit", onExit);
    child.stderr?.on("data", onStderr);
    child.stdout?.on("data", onStdout);
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(address)));
    });
  });
}

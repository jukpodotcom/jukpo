// Users, Spaces, membership entries, and records made through the Server's own API, for tests of who may do what.
import { randomBytes, randomUUID } from "node:crypto";
import {
  encodeBase64,
  newUserKeys,
  parseCreatedInviteAnswer,
  parseMembershipAnswer,
  parseRecordsAnswer,
  parseRefusal,
  parseSessionAnswer,
  parseSpacesAnswer,
  type NewUserBody,
  type RefusalCode,
  type SpaceKey,
  type SpacesAnswer,
  type UserKeys,
} from "@jukpo/core";
import {
  applyEntry,
  entryToWire,
  writeEntry,
  writeOpenEntry,
  type MemberUser,
  type Membership,
  type MembershipChange,
  type UnverifiedMembershipEntry,
} from "@jukpo/core/membership";
import { recordToWire, sealRecord, treeDocument } from "@jukpo/core/record";
import type { Sql } from "postgres";
import { expect } from "vitest";
import type { TestServer } from "./test-app";

export type TestUser = { id: string; username: string; token: string; keys: UserKeys };

/** A Space as its Owner's Device holds it: the membership its log reached and the current Space key. */
export type TestSpace = { id: string; membership: Membership; key: SpaceKey };

export type LaterChange = Exclude<MembershipChange, { type: "open" }>;

function userBody(username: string, keys: UserKeys): NewUserBody {
  return {
    username,
    displayName: username.toUpperCase(),
    salt: encodeBase64(randomBytes(16)),
    proof: encodeBase64(randomBytes(32)),
    wrappedKeys: encodeBase64(randomBytes(105)),
    recoveryProof: encodeBase64(randomBytes(32)),
    recoveryWrappedKeys: encodeBase64(randomBytes(105)),
    encryptionKey: encodeBase64(keys.encryption.publicKey),
    signingKey: encodeBase64(keys.signing.publicKey),
  };
}

/** Sets the Server up with `username` as its first Admin. */
export async function setupAdmin(server: TestServer, username = "alex"): Promise<TestUser> {
  const keys = await newUserKeys();
  const setupCode = (await server.setupCode()) ?? "";
  const res = await server.request("/setup", {
    method: "POST",
    body: { setupCode, serverName: "The House", ...userBody(username, keys) },
  });
  expect(res.status).toBe(200);
  const session = parseSessionAnswer(await res.json());
  if (!session) throw new Error("Expected a setup session");
  return { id: session.userId, username, token: session.token, keys };
}

/** Joins `username` through an Invite `admin` makes. */
export async function joinUser(server: TestServer, admin: TestUser, username: string): Promise<TestUser> {
  const invited = await server.request("/invites", { method: "POST", token: admin.token });
  const invite = parseCreatedInviteAnswer(await invited.json());
  if (!invite) throw new Error("Expected an Invite");
  const keys = await newUserKeys();
  const res = await server.request("/join", {
    method: "POST",
    body: { token: invite.token, ...userBody(username, keys) },
  });
  expect(res.status).toBe(200);
  const session = parseSessionAnswer(await res.json());
  if (!session) throw new Error("Expected a join session");
  return { id: session.userId, username, token: session.token, keys };
}

export function memberOf({ id, username, keys }: TestUser): MemberUser {
  return { id, username, signing: keys.signing.publicKey, encryption: keys.encryption.publicKey };
}

/** Opens a Space owned by `owner` through PUT /spaces/{id}. */
export async function openTestSpace(server: TestServer, owner: TestUser): Promise<TestSpace> {
  const id = randomUUID();
  const { entry, key } = await writeOpenEntry(id, owner);
  const res = await server.request(`/spaces/${id}`, {
    method: "PUT",
    token: owner.token,
    body: { entry: entryToWire(entry) },
  });
  expect(res.status).toBe(204);
  const applied = await applyEntry(id, undefined, entry, (userId) =>
    userId === owner.id ? memberOf(owner) : undefined,
  );
  if (!applied.ok) throw new Error(applied.reason);
  return { id, membership: applied.membership, key };
}

/** Writes `change` as `by` onto the Space's head, without sending it. */
export async function writeChange(
  space: TestSpace,
  by: TestUser,
  change: LaterChange,
): Promise<{ entry: UnverifiedMembershipEntry; next: TestSpace }> {
  const written = await writeEntry(space.membership, change, by.keys, space.key);
  const newcomer = written.entry.newcomer;
  const applied = await applyEntry(space.id, space.membership, written.entry, (userId) =>
    userId === newcomer?.id ? newcomer : undefined,
  );
  if (!applied.ok) throw new Error(applied.reason);
  return { entry: written.entry, next: { id: space.id, membership: applied.membership, key: written.key } };
}

/** Sends `entries` as `by` to POST /spaces/{id}/membership, answering with their numbers or the refusal. */
export async function sendEntries(
  server: TestServer,
  space: string,
  by: TestUser,
  entries: readonly UnverifiedMembershipEntry[],
): Promise<number[] | RefusalCode> {
  const res = await server.request(`/spaces/${space}/membership`, {
    method: "POST",
    token: by.token,
    body: { entries: entries.map(entryToWire) },
  });
  const json: unknown = await res.json();
  if (res.status === 200) {
    const answer = parseMembershipAnswer(json);
    if (!answer) throw new Error("Expected a membership answer");
    return answer.numbers;
  }
  const refusal = parseRefusal(json);
  if (!refusal) throw new Error(`Expected a refusal, got ${res.status}`);
  return refusal.error;
}

/** Writes and sends `change` as `by`, expecting the Server to number it, and returns the Space after it. */
export async function change(
  server: TestServer,
  space: TestSpace,
  by: TestUser,
  next: LaterChange,
): Promise<TestSpace & { number: number }> {
  const { entry, next: after } = await writeChange(space, by, next);
  const numbers = await sendEntries(server, space.id, by, [entry]);
  if (typeof numbers === "string") throw new Error(`Refused ${next.type}: ${numbers}`);
  return { ...after, number: numbers[0] ?? 0 };
}

/** Sends one tree record by `author` under key `key`, having read up to `read`; answers its number or the refusal. */
export async function writeRecord(
  server: TestServer,
  space: string,
  author: TestUser,
  key: SpaceKey,
  keyNumber: number,
  read = 0,
): Promise<number | RefusalCode> {
  const header = { space, kind: "change" as const, document: treeDocument, id: randomUUID(), key: keyNumber };
  const sealed = await sealRecord({ ...header, author: author.id, read }, Uint8Array.of(1), key, author.keys.signing);
  const res = await server.request(`/spaces/${space}/records`, {
    method: "POST",
    token: author.token,
    body: { records: [recordToWire(sealed)] },
  });
  const json: unknown = await res.json();
  if (res.status === 200) return parseRecordsAnswer(json)?.numbers[0] ?? 0;
  return parseRefusal(json)?.error ?? "bad-request";
}

/** GET /spaces as `user`. */
export async function spacesOf(server: TestServer, user: TestUser): Promise<SpacesAnswer> {
  const res = await server.request("/spaces", { token: user.token });
  expect(res.status).toBe(200);
  const answer = parseSpacesAnswer(await res.json());
  if (!answer) throw new Error("Expected a spaces answer");
  return answer;
}

/** POSTs `path` as `user` with an optional JSON body, answering with the status and refusal code, if any. */
export async function post(
  server: TestServer,
  path: string,
  user: TestUser,
  body?: unknown,
): Promise<{ status: number; refusal: RefusalCode | undefined; json: unknown }> {
  const res = await server.request(path, { method: "POST", token: user.token, body });
  const json: unknown = res.status === 204 ? undefined : await res.json();
  return { status: res.status, refusal: parseRefusal(json)?.error, json };
}

/** Holds one row of `table` locked FOR UPDATE on its own connection until `release`, to pause requests behind it. */
export async function holdRow(
  connect: () => Sql,
  table: "spaces" | "users",
  id: string,
): Promise<{ release: () => Promise<void> }> {
  const blocker = connect();
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let locked: () => void = () => {};
  const isLocked = new Promise<void>((resolve) => (locked = resolve));
  const done = blocker.begin(async (tx) => {
    await tx`select from ${tx(table)} where id = ${id} for update`;
    locked();
    await held;
  });
  await isLocked;
  return {
    release: async () => {
      release();
      await done;
    },
  };
}

/** Waits until at least `count` queries on the test database wait for a lock. */
export async function lockWaiters(inspector: Sql, count: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const [row] = await inspector<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
    if ((row?.n ?? 0) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${count} lock waiters`);
}

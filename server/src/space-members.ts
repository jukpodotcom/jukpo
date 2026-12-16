// Owns who is in each Space: the membership head its log has reached, kept so checking an entry never replays the log
// under the Space row lock, and the `members` table every read and write is judged by (M5 to M18, M23, A8, D1 to D6).
// The two differ only while a User who left or was deleted waits for the Owner's Device to write their removal.
import {
  hasExactKeys,
  isUuid,
  parseEncryptionKey,
  parseSigningKey,
  type LostReason,
  type MembershipAnswer,
  type RefusalCode,
} from "@jukpo/core";
import {
  applyEntry,
  parseEntry,
  readEntry,
  type KnownUserKeys,
  type Member,
  type MemberUser,
  type Membership,
  type MembershipChange,
  type MembershipRefusal,
  type UnverifiedMembershipEntry,
} from "@jukpo/core/membership";
import { Hono, type Context } from "hono";
import type { ISql, Sql } from "postgres";
import { sessionOf, type SignedIn } from "./accounts";
import { announceMembers, announceSpace } from "./events";
import { refuse } from "./wire";

type SpaceRole = "owner" | "editor" | "reader";

type LogMemberRow = {
  user_id: string;
  username: string;
  signing_key: Uint8Array;
  encryption_key: Uint8Array;
  role: SpaceRole;
};

class Refused extends Error {
  readonly code: RefusalCode;
  constructor(code: RefusalCode) {
    super(code);
    this.code = code;
  }
}

/** POST /spaces/{id}/membership, POST /spaces/{id}/leave, and DELETE /spaces/{id}, on the clock `now`. */
export function membershipRoutes(sql: Sql, now: () => Date): Hono {
  const routes = new Hono();

  routes.post("/spaces/:id/membership", async (c) => {
    const space = c.req.param("id");
    const sender = await requireSignedIn(sql, c, now());
    if (sender instanceof Response) return sender;
    const json: unknown = await c.req.json().catch(() => undefined);
    if (!isUuid(space) || !hasExactKeys(json, ["entries"])) return refuse(c, "bad-request");
    const raw: unknown = Reflect.get(json, "entries");
    if (!Array.isArray(raw) || raw.length === 0) return refuse(c, "bad-request");
    const entries: UnverifiedMembershipEntry[] = [];
    for (const item of raw) {
      const entry = await parseEntry(item);
      if (!entry) return refuse(c, "bad-request");
      entries.push(entry);
    }

    // A batch is numbered whole or not at all, so a refusal after earlier entries undoes them (M9).
    const answer = await sql
      .begin(async (tx) => {
        const appended = await appendEntries(tx, space, sender, entries, now());
        if (typeof appended === "string") throw new Refused(appended);
        return appended;
      })
      .catch((error: unknown) => {
        if (error instanceof Refused) return error;
        throw error;
      });
    return answer instanceof Refused ? refuse(c, answer.code) : c.json(answer);
  });

  // The Server lets a Member out at once, and the Owner's Device writes their removal with a new key (M13, M15). An
  // Owner leaves only by handing the Space over (M16), so cannot leave one nobody else is in (M18).
  routes.post("/spaces/:id/leave", async (c) => {
    const space = c.req.param("id");
    const sender = await requireSignedIn(sql, c, now());
    if (sender instanceof Response) return sender;
    if (!isUuid(space)) return refuse(c, "bad-request");
    const refusal = await sql.begin(async (tx) => {
      const role = await lockedRole(tx, space, sender.id);
      if (role === undefined) return "not-a-member";
      if (role === "owner") return "bad-request";
      await takeOut(tx, space, sender.id, "left");
      return undefined;
    });
    return refusal ? refuse(c, refusal) : c.body(null, 204);
  });

  routes.delete("/spaces/:id", async (c) => {
    const space = c.req.param("id");
    const sender = await requireSignedIn(sql, c, now());
    if (sender instanceof Response) return sender;
    if (!isUuid(space)) return refuse(c, "bad-request");
    const refusal = await sql.begin(async (tx) => {
      const role = await lockedRole(tx, space, sender.id);
      if (role === undefined) return "not-a-member";
      if (role !== "owner") return "not-owner";
      await deleteSpace(tx, space, "deleted");
      return undefined;
    });
    return refusal ? refuse(c, refusal) : c.body(null, 204);
  });

  return routes;
}

/**
 * Makes `space` with its opening entry, which its maker signed naming themselves Owner with the keys the Server holds
 * for them (M2, M3). Gives "held" for a Space the sender is already in and "not-a-member" for one the Server holds or
 * once held (D3), except a Space deleted with its maker, which their own Device may put back after an Undo (A13); its
 * numbers then go on from where they stopped, so none names two records.
 */
export async function openSpace(
  tx: ISql,
  space: string,
  entry: UnverifiedMembershipEntry,
  sender: SignedIn,
  at: Date,
): Promise<"made" | "held" | RefusalCode> {
  if (entry.change.type !== "open") return "bad-request";
  const owner = entry.change.owner;
  if (owner.id !== sender.id) return "bad-request";
  const pinned = await activeUserKeys(tx, owner);
  if (pinned === undefined) return "bad-request";
  const applied = await applyEntry(space, undefined, entry, (id) => (id === owner.id ? pinned : undefined));
  if (!applied.ok) return "bad-request";

  await tx`insert into spaces (id, created_at) values (${space}, ${at}) on conflict do nothing`;
  const [log] = await tx<{ latest: string }[]>`select latest from spaces where id = ${space} for update`;
  if (!log) throw new Error(`Space ${space} missing after insert`);
  const [held] = await tx`select from members where space_id = ${space} and user_id = ${sender.id}`;
  if (held) return "held";
  const [lost] = await tx<{ reason: LostReason }[]>`
    select reason from lost_spaces where space_id = ${space} and user_id = ${sender.id}`;
  const latest = Number(log.latest);
  if (latest > 0 && lost?.reason !== "deleted-with-user") return "not-a-member";

  const number = latest + 1;
  await tx`delete from lost_spaces where space_id = ${space} and user_id = ${sender.id}`;
  await tx`insert into members (space_id, user_id, role) values (${space}, ${owner.id}, 'owner')`;
  await keepEntry(tx, space, number, entry, at);
  await keepHead(tx, applied.membership);
  await tx`update spaces set latest = ${number}, owner_gone = false where id = ${space}`;
  await announceSpace(tx, space);
  return "made";
}

/**
 * Takes a User an Admin just deleted out of every Space at once (A8). Each Space they owned with others passes to the
 * successor the log names, who writes the take-over on their next sync (M17), or stays read-only for the rest if that
 * successor has left (M23). A Space nobody else is in is deleted with them (D4).
 */
export async function takeOutDeleted(tx: ISql, user: string): Promise<void> {
  const spaces = await tx<{ space_id: string; role: SpaceRole; successor: string | null }[]>`
    select m.space_id, m.role, s.successor
    from members m
    join spaces s on s.id = m.space_id
    where m.user_id = ${user}
    order by m.space_id
    for update of s`;
  for (const { space_id: space, role, successor } of spaces) {
    if (role === "owner") {
      const others = await tx<{ user_id: string }[]>`
        select user_id from members where space_id = ${space} and user_id <> ${user}`;
      if (others.length === 0) {
        await deleteSpace(tx, space, "deleted-with-user");
        continue;
      }
      if (others.some((other) => other.user_id === successor)) {
        await tx`update members set role = 'owner' where space_id = ${space} and user_id = ${successor}`;
      } else {
        await tx`update spaces set owner_gone = true where id = ${space}`;
      }
    }
    await takeOut(tx, space, user, "removed");
  }
}

/**
 * Fills the membership head of every Space whose log predates it, by replaying that log once. The Server runs it after
 * migrating, so every other path may rely on a held Space having a head.
 */
export async function fillMembershipHeads(sql: Sql): Promise<void> {
  const spaces = await sql<{ id: string }[]>`
    select distinct space_id as id from membership m join spaces s on s.id = m.space_id where s.head is null`;
  for (const { id: space } of spaces) {
    await sql.begin(async (tx) => {
      await tx`select from spaces where id = ${space} for update`;
      const rows = await tx<{ number: string; entry: Uint8Array; signature: Uint8Array }[]>`
        select number, entry, signature from membership where space_id = ${space} order by number`;
      let membership: Membership | undefined;
      for (const row of rows) {
        const entry = await readEntry(row.entry, row.signature);
        // Every stored entry passed `applyEntry` when it was numbered, so its own newcomer is the only key to trust.
        const applied = entry && (await applyEntry(space, membership, entry, (id) => trustedNewcomer(entry, id)));
        if (!entry || !applied?.ok) throw new Error(`Entry ${row.number} of Space ${space} does not replay`);
        membership = applied.membership;
        await tx`update membership set hash = ${entry.hash} where space_id = ${space} and number = ${row.number}`;
      }
      if (membership) await keepHead(tx, membership);
    });
  }
}

/**
 * Numbers `entries` after the Space's latest, all or none, once each follows the stored head, and gives an entry the
 * log already holds the number it has (M8, M9). Only the Owner the Server lets in sends them (M5); for a take-over,
 * that is the successor it promoted when an Admin deleted the Owner (A8).
 */
async function appendEntries(
  tx: ISql,
  space: string,
  sender: SignedIn,
  entries: readonly UnverifiedMembershipEntry[],
  at: Date,
): Promise<MembershipAnswer | RefusalCode> {
  const [log] = await tx<{ latest: string }[]>`select latest from spaces where id = ${space} for update`;
  if (!log) return "not-a-member";
  const role = await roleOf(tx, space, sender.id);
  if (role === undefined) return "not-a-member";
  let membership = await headOf(tx, space);
  if (membership === undefined) return "not-a-member";

  let latest = Number(log.latest);
  const numbers: number[] = [];
  const affected: string[] = [];
  for (const entry of entries) {
    const [held] = await tx<{ number: string }[]>`
      select number from membership where space_id = ${space} and hash = ${entry.hash}`;
    if (held) {
      numbers.push(Number(held.number));
      continue;
    }
    if (role !== "owner") return "not-owner";
    const newcomer = entry.newcomer === null ? undefined : await activeUserKeys(tx, entry.newcomer);
    if (entry.newcomer !== null && newcomer === undefined) return "unknown-user";
    const applied = await applyEntry(space, membership, entry, (id) =>
      id === entry.newcomer?.id ? newcomer : undefined,
    );
    if (!applied.ok) return refusalFor(applied.reason);
    if (applied.signer.id !== sender.id) return "not-owner";
    const refusal = await follow(tx, space, entry.change, affected);
    if (refusal) return refusal;
    membership = applied.membership;
    await keepEntry(tx, space, ++latest, entry, at);
    numbers.push(latest);
  }

  if (latest > Number(log.latest)) {
    await keepHead(tx, membership);
    await tx`update spaces set latest = ${latest} where id = ${space}`;
    await announceMembers(tx, space, affected);
  }
  return { numbers };
}

function refusalFor(reason: MembershipRefusal): RefusalCode {
  if (reason === "out-of-order") return "outdated";
  if (reason === "untrusted-user") return "unknown-user";
  return "bad-request";
}

/**
 * Brings `members` in step with one verified change: a grant lets its User in, a role change or hand-over names
 * someone the Server still lets in (M7), and a removal or hand-over takes its User out (M14, M16).
 */
async function follow(
  tx: ISql,
  space: string,
  change: MembershipChange,
  affected: string[],
): Promise<RefusalCode | undefined> {
  switch (change.type) {
    case "grant":
      await tx`
        insert into members (space_id, user_id, role) values (${space}, ${change.member.id}, ${change.role})
        on conflict (space_id, user_id) do update set role = excluded.role`;
      await tx`delete from lost_spaces where space_id = ${space} and user_id = ${change.member.id}`;
      affected.push(change.member.id);
      return undefined;
    case "role":
      if ((await roleOf(tx, space, change.user)) === undefined) return "outdated";
      await tx`update members set role = ${change.role} where space_id = ${space} and user_id = ${change.user}`;
      affected.push(change.user);
      return undefined;
    case "remove":
      if ((await roleOf(tx, space, change.user)) !== undefined) await takeOut(tx, space, change.user, "removed");
      affected.push(change.user);
      return undefined;
    case "hand-over": {
      if ((await roleOf(tx, space, change.to)) === undefined) return "outdated";
      const [outgoing] = await tx<{ user_id: string }[]>`
        select user_id from members where space_id = ${space} and role = 'owner'`;
      await tx`update members set role = 'owner' where space_id = ${space} and user_id = ${change.to}`;
      if (outgoing) await takeOut(tx, space, outgoing.user_id, "handed-over");
      affected.push(change.to);
      return undefined;
    }
    case "rekey":
    case "take-over":
      return undefined;
    case "open":
      return "bad-request";
  }
}

/** Locks the Space row (N15), then reads `user`'s role, so a change committed while waiting is seen. */
async function lockedRole(tx: ISql, space: string, user: string): Promise<SpaceRole | undefined> {
  const [log] = await tx`select from spaces where id = ${space} for update`;
  return log ? roleOf(tx, space, user) : undefined;
}

async function roleOf(tx: ISql, space: string, user: string): Promise<SpaceRole | undefined> {
  const [member] = await tx<{ role: SpaceRole }[]>`
    select role from members where space_id = ${space} and user_id = ${user}`;
  return member?.role;
}

/**
 * Takes `user` out of `space` at once: the Server lets them in no more and tells their Devices why (D6), and the
 * Owner's Device writes the removal on its next sync (M13).
 */
async function takeOut(tx: ISql, space: string, user: string, reason: LostReason): Promise<void> {
  await tx`delete from members where space_id = ${space} and user_id = ${user}`;
  await tx`
    insert into lost_spaces (user_id, space_id, reason) values (${user}, ${space}, ${reason})
    on conflict (user_id, space_id) do update set reason = excluded.reason`;
  await announceMembers(tx, space, [user]);
}

/**
 * Deletes `space` for everyone the Server lets in, who each lose it for `reason`, and drops its log. Its row and latest
 * number stay, so its ID never names another Space (D3) and a put-back Space numbers on (A13).
 */
async function deleteSpace(tx: ISql, space: string, reason: "deleted" | "deleted-with-user"): Promise<void> {
  const members = await tx<{ user_id: string }[]>`select user_id from members where space_id = ${space}`;
  for (const { user_id: user } of members) await takeOut(tx, space, user, reason);
  await tx`delete from records where space_id = ${space}`;
  await tx`delete from membership where space_id = ${space}`;
  await tx`delete from log_members where space_id = ${space}`;
  await tx`
    update spaces set head = null, successor = null, rekey_owed = false, owner_gone = false, key = 1
    where id = ${space}`;
}

/** The membership head of a held Space, or undefined for one never opened or since deleted. */
async function headOf(tx: ISql, space: string): Promise<Membership | undefined> {
  const [head] = await tx<{ head: string | null; successor: string | null; rekey_owed: boolean; key: number }[]>`
    select head, successor, rekey_owed, key from spaces where id = ${space}`;
  if (!head?.head) return undefined;
  const rows = await tx<LogMemberRow[]>`
    select user_id, username, signing_key, encryption_key, role
    from log_members where space_id = ${space} order by position`;
  let owner: MemberUser | undefined;
  const members: Member[] = [];
  for (const row of rows) {
    const user = memberUserOf(row);
    if (row.role === "owner") owner = user;
    else members.push({ ...user, role: row.role });
  }
  if (owner === undefined) throw new Error(`Space ${space} has a head without an Owner`);
  return {
    space,
    owner,
    members,
    successor: head.successor,
    key: head.key,
    head: head.head,
    rekeyOwed: head.rekey_owed,
  };
}

/** Stores `membership` as the head its log reached, with the key every write is judged by (N12). */
async function keepHead(tx: ISql, membership: Membership): Promise<void> {
  const { space, owner, members, successor, key, head, rekeyOwed } = membership;
  await tx`delete from log_members where space_id = ${space}`;
  const rows = [{ ...owner, role: "owner" as const }, ...members].map((user, position) => ({
    space_id: space,
    user_id: user.id,
    username: user.username,
    signing_key: user.signing,
    encryption_key: user.encryption,
    role: user.role,
    position,
  }));
  const columns = ["space_id", "user_id", "username", "signing_key", "encryption_key", "role", "position"] as const;
  await tx`insert into log_members ${tx(rows, columns)}`;
  await tx`
    update spaces
    set head = ${head}, successor = ${successor}, rekey_owed = ${rekeyOwed}, key = ${key}
    where id = ${space}`;
}

async function keepEntry(
  tx: ISql,
  space: string,
  number: number,
  entry: UnverifiedMembershipEntry,
  at: Date,
): Promise<void> {
  await tx`
    insert into membership (space_id, number, entry, signature, hash, at)
    values (${space}, ${number}, ${entry.bytes}, ${entry.signature}, ${entry.hash}, ${at})`;
}

/**
 * The keys the Server holds for `user`, if it has them under that username and they are neither deleted nor disabled
 * (M7, A7). It holds their row until `tx` ends, so an Admin deleting them at once waits, then takes them out (A8).
 */
async function activeUserKeys(tx: ISql, user: MemberUser): Promise<KnownUserKeys | undefined> {
  const [row] = await tx<{ username: string; signing_key: Uint8Array; encryption_key: Uint8Array }[]>`
    select username, signing_key, encryption_key
    from users
    where id = ${user.id} and deleted_at is null and not disabled
    for share`;
  if (!row || row.username !== user.username) return undefined;
  const signing = parseSigningKey(row.signing_key);
  const encryption = parseEncryptionKey(row.encryption_key);
  if (!signing || !encryption) throw new Error(`Corrupt public keys stored for user ${user.id}`);
  return { signing, encryption };
}

function memberUserOf(row: LogMemberRow): MemberUser {
  const signing = parseSigningKey(row.signing_key);
  const encryption = parseEncryptionKey(row.encryption_key);
  if (!signing || !encryption) throw new Error(`Corrupt keys stored for log member ${row.user_id}`);
  return { id: row.user_id, username: row.username, signing, encryption };
}

function trustedNewcomer(entry: UnverifiedMembershipEntry, id: string): KnownUserKeys | undefined {
  return id === entry.newcomer?.id ? entry.newcomer : undefined;
}

async function requireSignedIn(sql: ISql, c: Context, at: Date): Promise<SignedIn | Response> {
  const session = await sessionOf(sql, c, at);
  return session.state === "signed-in" ? session.user : refuse(c, session.state);
}

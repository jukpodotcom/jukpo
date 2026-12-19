// Owns who is in each Space: the membership head its log has reached, kept so checking an entry never replays the log,
// and the `members` table every read and write is judged by (M2 to M18, A8, A11, A13, D1 to D6). The two differ while
// a User who left waits for the Owner's Device to write their removal, and while a Space is held for a deleted Owner.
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
  type KnownUserKeys,
  type Member,
  type MemberUser,
  type Membership,
  type MembershipChange,
  type MembershipRefusal,
  type UnverifiedMembershipEntry,
} from "@jukpo/core/membership";
import { Hono } from "hono";
import type { ISql, Sql } from "postgres";
import { eraseDeletedUser, leaseEnd, requireSignedIn, type SignedIn } from "./accounts";
import { announceMembers, announceSpace } from "./events";
import { Refused, refuse } from "./wire";

/** A Member's role in a Space as the Server lets them in. */
export type SpaceRole = "owner" | "editor" | "reader";

type LogMemberRow = {
  user_id: string;
  username: string;
  signing_key: Uint8Array;
  encryption_key: Uint8Array;
  role: SpaceRole;
};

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
      await announceMembers(tx, space, [sender.id]);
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
      await deleteSpace(tx, space);
      return undefined;
    });
    return refusal ? refuse(c, refusal) : c.body(null, 204);
  });

  return routes;
}

/**
 * Makes `space` with the opening entry its maker signed as Owner (M2, M3); a Member's resend of it is "resent" (M2).
 * A Space ID once used is refused (D3).
 */
export async function openSpace(
  tx: ISql,
  space: string,
  entry: UnverifiedMembershipEntry,
  sender: SignedIn,
  at: Date,
): Promise<"made" | "resent" | RefusalCode> {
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
  const [member] = await tx`select from members where space_id = ${space} and user_id = ${sender.id}`;
  if (member) {
    // Only the same opening entry is a resend; any other carries a key nobody else has (M2).
    return (await numberOf(tx, space, entry.hash)) === undefined ? "outdated" : "resent";
  }
  if (Number(log.latest) > 0) return "not-a-member";

  const number = 1;
  await tx`insert into members (space_id, user_id, role) values (${space}, ${owner.id}, 'owner')`;
  await keepEntry(tx, space, number, entry, at);
  await keepHead(tx, applied.membership);
  await tx`update spaces set latest = ${number} where id = ${space}`;
  await announceSpace(tx, space);
  return "made";
}

/**
 * Takes a User an Admin just deleted out of every Space at once (A8). Each Space they own is held for the Lease with
 * everyone taken out as `owner-deleted`, so Undo can let them all back in (A11, D4).
 */
export async function takeOutDeleted(tx: ISql, user: string, at: Date): Promise<void> {
  // A User waiting in another Owner's held Space loses it for good, as they would a live one, so Undo of either
  // deletion never lets them back in (A11, A12).
  await tx`update lost_spaces set reason = 'removed' where user_id = ${user} and reason = 'owner-deleted'`;
  const spaces = await tx<{ space_id: string }[]>`
    select space_id from members where user_id = ${user} order by space_id`;
  for (const { space_id: space } of spaces) {
    // Read after the lock, so a hand-over committed while waiting decides what this User was (M16).
    const role = await lockedRole(tx, space, user);
    if (role === undefined) continue;
    if (role !== "owner") {
      await takeOut(tx, space, user, "removed");
      await announceMembers(tx, space, [user]);
      continue;
    }
    const everyone = await tx<{ user_id: string }[]>`select user_id from members where space_id = ${space}`;
    for (const { user_id: member } of everyone) await takeOut(tx, space, member, "owner-deleted");
    await tx`update spaces set held_for = ${user}, held_until = ${leaseEnd(at)} where id = ${space}`;
    await announceMembers(
      tx,
      space,
      everyone.map((member) => member.user_id),
    );
  }
}

/** Lets back in everyone deleting `user` took out of the Spaces they own and who is not deleted since (A11, A12). */
export async function restoreHeld(tx: ISql, user: string): Promise<void> {
  const spaces = await tx<{ id: string }[]>`select id from spaces where held_for = ${user} order by id`;
  for (const { id: space } of spaces) {
    await tx`select from spaces where id = ${space} for update`;
    const back = await tx<{ user_id: string; role: SpaceRole }[]>`
      select l.user_id, m.role
      from lost_spaces l
      join log_members m on m.space_id = l.space_id and m.user_id = l.user_id
      where l.space_id = ${space} and l.reason = 'owner-deleted'`;
    for (const { user_id: member, role } of back) {
      await tx`insert into members (space_id, user_id, role) values (${space}, ${member}, ${role})`;
      await tx`delete from lost_spaces where space_id = ${space} and user_id = ${member}`;
    }
    await tx`update spaces set held_for = null, held_until = null where id = ${space}`;
    await announceMembers(
      tx,
      space,
      back.map((member) => member.user_id),
    );
  }
}

/**
 * Deletes every Space whose Owner's Lease ran out unrestored, as if they had deleted it, and erases that Owner with it
 * (A14, D4). The Owner's row locks first, as Undo takes it, so a racing Undo either wins or finds nobody (A11).
 */
export async function purgeLapsedHolds(sql: Sql, now: Date): Promise<void> {
  const lapsed = await sql<{ id: string; held_for: string | null }[]>`
    select id, held_for from spaces where held_until <= ${now} order by id`;
  for (const { id: space, held_for: owner } of lapsed) {
    await sql.begin(async (tx) => {
      if (owner !== null) {
        const [user] = await tx<
          { deleted_at: Date | null }[]
        >`select deleted_at from users where id = ${owner} for update`;
        if (user && user.deleted_at === null) return;
      }
      const [log] = await tx<{ held_until: Date | null }[]>`
        select held_until from spaces where id = ${space} for update`;
      if (!log?.held_until || log.held_until > now) return;
      const lost = await tx<{ user_id: string }[]>`
        update lost_spaces set reason = 'deleted' where space_id = ${space} and reason = 'owner-deleted'
        returning user_id`;
      await dropContent(tx, space);
      if (owner !== null) await eraseDeletedUser(tx, owner);
      await announceMembers(
        tx,
        space,
        lost.map((row) => row.user_id),
      );
    });
  }
}

/**
 * Numbers `entries` after the Space's latest, all or none, once each follows the stored head, and gives an entry the
 * log already holds the number it has (M8, M9). Only the Owner the Server lets in sends them (M5).
 */
async function appendEntries(
  tx: ISql,
  space: string,
  sender: SignedIn,
  entries: readonly UnverifiedMembershipEntry[],
  at: Date,
): Promise<MembershipAnswer | RefusalCode> {
  // Newcomers' rows lock before the Space's, the order an Admin's deletion takes them in, so the two cannot deadlock.
  const newcomers = new Map<UnverifiedMembershipEntry, KnownUserKeys | undefined>();
  const joining = entries.flatMap((entry) => (entry.newcomer ? [{ entry, newcomer: entry.newcomer }] : []));
  for (const { entry, newcomer } of joining.sort((a, b) => a.newcomer.id.localeCompare(b.newcomer.id))) {
    newcomers.set(entry, await activeUserKeys(tx, newcomer));
  }
  const [log] = await tx<{ latest: string; held_until: Date | null }[]>`
    select latest, held_until from spaces where id = ${space} for update`;
  // A held Space answers nobody, not even with the number of an entry they resend (A13).
  if (!log || log.held_until !== null) return "not-a-member";
  let role = await roleOf(tx, space, sender.id);
  let membership = await headOf(tx, space);
  if (membership === undefined) return "not-a-member";

  let latest = Number(log.latest);
  const numbers: number[] = [];
  const affected: string[] = [];
  for (const entry of entries) {
    // A resent entry answers with its number even after it took its sender out, as a hand-over does (M9).
    const kept = await numberOf(tx, space, entry.hash);
    if (kept !== undefined) {
      numbers.push(kept);
      continue;
    }
    if (role === undefined) return "not-a-member";
    if (role !== "owner") return "not-owner";
    // A hand-over takes its sender out, so the rest of its batch is no longer theirs to send (M16).
    if (entry.change.type === "hand-over") role = undefined;
    const newcomer = entry.newcomer === null ? undefined : newcomers.get(entry);
    if (entry.newcomer !== null && newcomer === undefined) return "unknown-user";
    const applied = await applyEntry(space, membership, entry, (id) =>
      id === entry.newcomer?.id ? newcomer : undefined,
    );
    if (!applied.ok) return refusalOfEntry(applied.reason);
    if (applied.signer.id !== sender.id) return "not-owner";
    const refusal = await follow(tx, space, entry.change, sender.id, affected);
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

function refusalOfEntry(reason: MembershipRefusal): RefusalCode {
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
  sender: string,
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
      // A Space has one Owner at a time, so the outgoing one leaves before the new one steps in (M6).
      if (outgoing) await takeOut(tx, space, outgoing.user_id, "handed-over");
      await tx`update members set role = 'owner' where space_id = ${space} and user_id = ${change.to}`;
      affected.push(change.to, ...(outgoing ? [outgoing.user_id] : []));
      return undefined;
    }
    case "rekey":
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
 * Takes `user` out of `space` at once, keeping why for their Devices (D6); the Owner's Device writes the removal on its
 * next sync (M13). Callers announce everyone a change took out in one notification.
 */
async function takeOut(tx: ISql, space: string, user: string, reason: LostReason): Promise<void> {
  await tx`delete from members where space_id = ${space} and user_id = ${user}`;
  await tx`
    insert into lost_spaces (user_id, space_id, reason) values (${user}, ${space}, ${reason})
    on conflict (user_id, space_id) do update set reason = excluded.reason`;
}

/** Deletes `space` for everyone the Server lets in, who each lose it as `deleted` (D1, D2). */
async function deleteSpace(tx: ISql, space: string): Promise<void> {
  const members = await tx<{ user_id: string }[]>`select user_id from members where space_id = ${space}`;
  for (const { user_id: user } of members) await takeOut(tx, space, user, "deleted");
  await dropContent(tx, space);
  await announceMembers(
    tx,
    space,
    members.map((member) => member.user_id),
  );
}

/** Drops a Space's records and log for good, keeping its row and latest number so its ID never names another (D3). */
async function dropContent(tx: ISql, space: string): Promise<void> {
  await tx`delete from records where space_id = ${space}`;
  await tx`delete from record_ids where space_id = ${space}`;
  await tx`delete from comment_threads where space_id = ${space}`;
  await tx`delete from comment_authors where space_id = ${space}`;
  await tx`delete from erased_notes where space_id = ${space}`;
  await tx`delete from membership where space_id = ${space}`;
  await tx`delete from log_members where space_id = ${space}`;
  await tx`
    update spaces set head = null, rekey_owed = false, key = 1, held_for = null, held_until = null where id = ${space}`;
}

/** The membership head the Space's log reached, or undefined for one never opened or since deleted. */
async function headOf(tx: ISql, space: string): Promise<Membership | undefined> {
  const [log] = await tx<{ head: string | null; rekey_owed: boolean; key: number }[]>`
    select head, rekey_owed, key from spaces where id = ${space}`;
  if (!log?.head) return undefined;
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
    key: log.key,
    head: log.head,
    rekeyOwed: log.rekey_owed,
  };
}

/** The number the log gave the entry hashing to `hash`, if it holds it (M9). */
async function numberOf(tx: ISql, space: string, hash: string): Promise<number | undefined> {
  const [kept] = await tx<{ number: string }[]>`
    select number from membership where space_id = ${space} and hash = ${hash}`;
  return kept ? Number(kept.number) : undefined;
}

/** Stores `membership` as the head its log reached, with the key every write is judged by (N12). */
async function keepHead(tx: ISql, membership: Membership): Promise<void> {
  const { space, owner, members, key, head, rekeyOwed } = membership;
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
    set head = ${head}, rekey_owed = ${rekeyOwed}, key = ${key}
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

// The only reader and writer of `note_versions`: each Page's saved Versions as this Device holds them, filed by the
// Server or waiting for one local Account to send them, thinned by the same rule the Server applies (N11).
import { decodeVersionPayload, thinnedVersions, type VersionSnapshot } from "@jukpo/core/versions";
import type { CommentAuthor } from "../../bridge";
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { namedAuthor } from "./known-users";
import { boolCol, bytesCol, nullableNumberCol, numberCol, stringCol } from "./schema";

/** A Version waiting for its Account to send it, with the log position it was saved against. */
export type PendingVersion = { id: string; noteId: string; savedAt: number; readTo: number; payload: Uint8Array };

/** A Version the Server filed at `filedAt`, from an Owner or Editor as the verified membership log judged it. */
export type ConfirmedVersion = {
  spaceId: string;
  noteId: string;
  id: string;
  recordNumber: number;
  savedAt: number;
  filedAt: number;
  author: string;
  payload: Uint8Array;
};

/** A Version as this Device holds it, with what it kept; `pending` until the Server files it. */
export type StoredVersion = {
  id: string;
  noteId: string;
  savedAt: number;
  author: CommentAuthor;
  pending: boolean;
  snapshot: VersionSnapshot;
};

export type VersionsStore = {
  /**
   * Keeps `payload` as a new Version by the Account's User on a Page that exists and is not erased, or throws.
   * Answers null, keeping nothing, when the Page's newest Version already holds exactly `payload`.
   */
  recordLocal(
    accountId: string,
    spaceId: string,
    noteId: string,
    savedAt: number,
    payload: Uint8Array,
  ): Promise<StoredVersion | null>;
  /**
   * Keeps a filed Version, replacing a pending copy of it, and thins the Page at `filedAt` as the Server did then.
   * Answers false, keeping nothing, when its Page is erased.
   */
  upsertConfirmed(version: ConfirmedVersion): Promise<boolean>;
  /** Whether `accountId` has Versions the Server has not filed yet, sendable now or not. */
  hasPending(accountId: string, spaceId: string): Promise<boolean>;
  /** Pending Versions `accountId` may send now, oldest first, leaving out Pages not yet filed or erased. */
  nextSendable(accountId: string, spaceId: string): Promise<PendingVersion[]>;
  /** Marks sent Versions filed at their numbers, unless a pull already filed them, and answers the Pages changed. */
  acknowledgePending(
    spaceId: string,
    filed: readonly { id: string; recordNumber: number }[],
    now?: number,
  ): Promise<string[]>;
  /** The Page's Versions this App can read, newest first. */
  list(spaceId: string, noteId: string): Promise<StoredVersion[]>;
  get(spaceId: string, noteId: string, versionId: string): Promise<StoredVersion | undefined>;
};

/** Drops every Version (filed or pending) of an erased Page. */
export async function dropNoteVersionsTx(tx: SqlConnection, spaceId: string, noteId: string): Promise<void> {
  await tx.execute(`delete from note_versions where space_id = ? and note_id = ?`, [spaceId, noteId]);
}

/** Drops filed Versions when resetting a Space copy, keeping unsent ones across the revert (N11, N13). */
export async function dropFiledVersionsTx(tx: SqlConnection, spaceId: string): Promise<void> {
  await tx.execute(`delete from note_versions where space_id = ? and record_number is not null`, [spaceId]);
}

/** Drops one Account's unsent Versions as it leaves the Space on this Device. */
export async function dropAccountVersionsTx(tx: SqlConnection, spaceId: string, accountId: string): Promise<void> {
  await tx.execute(`delete from note_versions where space_id = ? and account_id = ?`, [spaceId, accountId]);
}

const selectVersions = `
  select v.id, v.note_id, v.saved_at, v.author, v.payload, v.record_number,
         coalesce(ku.username, a.username, m.username) as username,
         coalesce(nullif(trim(ku.display_name), ''), nullif(trim(a.display_name), '')) as display_name
  from note_versions v
  join spaces s on s.id = v.space_id
  left join known_users ku on ku.server_origin = s.server_origin and ku.user_id = v.author
  left join accounts a on a.server_origin = s.server_origin and a.user_id = v.author
  left join space_members m on m.space_id = v.space_id and m.user_id = v.author`;

export function createVersionsStore(driver: SqlDriver): VersionsStore {
  return {
    async recordLocal(accountId, spaceId, noteId, savedAt, payload) {
      const id = crypto.randomUUID();
      const kept = await driver.transaction(async (tx) => {
        const [hold] = await tx.query(
          `select s.read_to, a.user_id
           from account_spaces h
           join spaces s on s.id = h.space_id
           join accounts a on a.id = h.account_id
           where h.account_id = ? and h.space_id = ?`,
          [accountId, spaceId],
        );
        if (hold === undefined) throw new Error(`Space not held: ${spaceId}`);
        const [note] = await tx.query(`select erased from notes where space_id = ? and id = ?`, [spaceId, noteId]);
        if (note === undefined || boolCol(note, "erased")) throw new Error("That page no longer exists.");
        const [newest] = await tx.query(
          `select payload from note_versions where space_id = ? and note_id = ?
           order by saved_at desc, id desc limit 1`,
          [spaceId, noteId],
        );
        if (newest !== undefined && sameBytes(bytesCol(newest, "payload"), payload)) return false;
        await tx.execute(
          `insert into note_versions (space_id, note_id, id, account_id, record_number, read_to, saved_at, author,
                                      payload)
           values (?, ?, ?, ?, null, ?, ?, ?, ?)`,
          [spaceId, noteId, id, accountId, numberCol(hold, "read_to"), savedAt, stringCol(hold, "user_id"), payload],
        );
        await thinPendingTx(tx, spaceId, noteId, accountId, savedAt);
        return true;
      });
      if (!kept) return null;
      const [row] = await driver.query(`${selectVersions} where v.space_id = ? and v.id = ?`, [spaceId, id]);
      return row === undefined ? null : (toStoredVersion(row) ?? null);
    },

    async upsertConfirmed(version) {
      return driver.transaction(async (tx) => {
        const erased = await tx.query(`select 1 as found from notes where space_id = ? and id = ? and erased = 1`, [
          version.spaceId,
          version.noteId,
        ]);
        if (erased.length > 0) return false;
        await tx.execute(
          `insert into note_versions (space_id, note_id, id, account_id, record_number, saved_at, author, payload)
           values (?, ?, ?, null, ?, ?, ?, ?)
           on conflict (space_id, id) do update set
             account_id = null,
             record_number = excluded.record_number,
             saved_at = excluded.saved_at,
             author = excluded.author,
             payload = excluded.payload`,
          [
            version.spaceId,
            version.noteId,
            version.id,
            version.recordNumber,
            version.savedAt,
            version.author,
            version.payload,
          ],
        );
        await thinConfirmedTx(tx, version.spaceId, version.noteId, version.filedAt);
        return true;
      });
    },

    async hasPending(accountId, spaceId) {
      const rows = await driver.query(
        `select 1 as found from note_versions where account_id = ? and space_id = ? and record_number is null limit 1`,
        [accountId, spaceId],
      );
      return rows.length > 0;
    },

    async nextSendable(accountId, spaceId) {
      const rows = await driver.query(
        `select v.id, v.note_id, v.saved_at, v.read_to, v.payload
         from note_versions v
         join notes n on n.space_id = v.space_id and n.id = v.note_id
         where v.account_id = ? and v.space_id = ? and v.record_number is null
           and n.erased = 0 and n.unfiled_by is null
           and not exists (select 1 from pending_reverts pr where pr.space_id = v.space_id)
           and not exists (
             select 1 from outbox o
             where o.space_id = v.space_id and o.document = v.note_id and o.account_id != v.account_id
           )
         order by v.saved_at asc, v.id asc`,
        [accountId, spaceId],
      );
      return rows.map((row) => ({
        id: stringCol(row, "id"),
        noteId: stringCol(row, "note_id"),
        savedAt: numberCol(row, "saved_at"),
        readTo: numberCol(row, "read_to"),
        payload: bytesCol(row, "payload"),
      }));
    },

    async acknowledgePending(spaceId, filed, now = Date.now()) {
      return driver.transaction(async (tx) => {
        const notes = new Set<string>();
        const ackedByNote = new Map<string, Set<string>>();
        for (const { id, recordNumber } of filed) {
          // A pull that filed the Version first already holds the Server's copy; one thinned meanwhile stays gone.
          const [row] = await tx.query(
            `select note_id from note_versions where space_id = ? and id = ? and record_number is null`,
            [spaceId, id],
          );
          if (row === undefined) continue;
          const noteId = stringCol(row, "note_id");
          await tx.execute(
            `update note_versions set record_number = ?, account_id = null where space_id = ? and id = ?`,
            [recordNumber, spaceId, id],
          );
          notes.add(noteId);
          const ids = ackedByNote.get(noteId) ?? new Set<string>();
          ids.add(id);
          ackedByNote.set(noteId, ids);
        }
        // Match Server thinning (N11): if none of the acknowledged Versions survive, drop only them.
        for (const [noteId, ackedIds] of ackedByNote) {
          await thinConfirmedTx(tx, spaceId, noteId, now, ackedIds);
        }
        return [...notes];
      });
    },

    async list(spaceId, noteId) {
      const rows = await driver.query(
        `${selectVersions} where v.space_id = ? and v.note_id = ? order by v.saved_at desc, v.id desc`,
        [spaceId, noteId],
      );
      return rows.flatMap((row) => toStoredVersion(row) ?? []);
    },

    async get(spaceId, noteId, versionId) {
      const [row] = await driver.query(`${selectVersions} where v.space_id = ? and v.note_id = ? and v.id = ?`, [
        spaceId,
        noteId,
        versionId,
      ]);
      return row === undefined ? undefined : toStoredVersion(row);
    },
  };
}

/**
 * Deletes confirmed Versions `thinnedVersions` drops at `now` (N11), never touching unsent pending Versions (N13).
 * When `freshIds` is supplied and none of them survive, deletes only `freshIds` so existing confirmed rows match the
 * Server.
 */
async function thinConfirmedTx(
  tx: SqlConnection,
  spaceId: string,
  noteId: string,
  now: number,
  freshIds?: ReadonlySet<string>,
): Promise<void> {
  const rows = await tx.query(
    `select id, saved_at from note_versions where space_id = ? and note_id = ? and record_number is not null`,
    [spaceId, noteId],
  );
  const versions = rows.map((row) => ({ id: stringCol(row, "id"), saved: numberCol(row, "saved_at") }));
  const kept = new Set(thinnedVersions(versions, now).map((version) => version.id));
  const dropOnlyFresh = freshIds !== undefined && ![...freshIds].some((id) => kept.has(id));
  for (const version of versions) {
    if (dropOnlyFresh ? !freshIds.has(version.id) : kept.has(version.id)) continue;
    await tx.execute(`delete from note_versions where space_id = ? and id = ?`, [spaceId, version.id]);
  }
}

/** Deletes only this Account's own pending Versions `thinnedVersions` drops at `now`, never touching confirmed rows. */
async function thinPendingTx(
  tx: SqlConnection,
  spaceId: string,
  noteId: string,
  accountId: string,
  now: number,
): Promise<void> {
  const rows = await tx.query(
    `select id, saved_at from note_versions
     where space_id = ? and note_id = ? and account_id = ? and record_number is null`,
    [spaceId, noteId, accountId],
  );
  const versions = rows.map((row) => ({ id: stringCol(row, "id"), saved: numberCol(row, "saved_at") }));
  const kept = new Set(thinnedVersions(versions, now).map((version) => version.id));
  for (const version of versions) {
    if (kept.has(version.id)) continue;
    await tx.execute(`delete from note_versions where space_id = ? and id = ?`, [spaceId, version.id]);
  }
}

/** The row as a Version, or undefined when this App cannot read its payload, such as one a later App saved. */
function toStoredVersion(row: SqlRow): StoredVersion | undefined {
  const snapshot = decodeVersionPayload(bytesCol(row, "payload"));
  if (snapshot === undefined) return undefined;
  const author = stringCol(row, "author");
  return {
    id: stringCol(row, "id"),
    noteId: stringCol(row, "note_id"),
    savedAt: numberCol(row, "saved_at"),
    author: namedAuthor(author, row),
    pending: nullableNumberCol(row, "record_number") === null,
    snapshot,
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

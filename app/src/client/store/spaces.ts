// Local Space copies shared across Accounts on the same Device, with SpaceNameAndLook CRDT and SQL catalog counts.
import type { SpaceRole } from "@jukpo/core/membership";
import { nameDocument, treeDocument } from "@jukpo/core/record";
import { emptyNameAndLook, SpaceNameAndLook, type NameAndLook } from "@jukpo/core/space-name";
import { emptyTreeState } from "@jukpo/core/space-tree";
import type { SpaceRefusal } from "../../bridge";
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { toAttachmentFile, type DroppedFiles } from "./attachments";
import { dropAccountCommentsTx } from "./comments";
import { enqueueChangeTx } from "./outbox";
import { seedOwnerTx } from "./space-members";
import {
  boolCol,
  bytesCol,
  nullableBytesCol,
  nullableNumberCol,
  nullableStringCol,
  numberCol,
  refusalCol,
  roleCol,
  stringCol,
} from "./schema";
import { dropAccountVersionsTx } from "./versions";

export type LocalSpaceRole = SpaceRole;

/**
 * How an Account holds a Space: `live` while the Server lets it in, `held` while the Server holds the Space for its
 * deleted Owner (read-only until Undo, ADR 0009), and `lost` once the Server took it away while it still had refused
 * edits to export (N13).
 */
export type SpaceAccess = "live" | "held" | "lost";

/** An Account holding a Space on this Device, with what the Lease lock (D7) judges it by. */
export type SpaceHolder = { accountId: string; lastSyncedAt: number | null; access: SpaceAccess; role: LocalSpaceRole };

export type StoredSpace = {
  id: string;
  serverOrigin: string;
  name: string;
  color: string | null;
  icon: string | null;
  readTo: number;
  createdAt: number;
  updatedAt: number;
};

export type AccountSpaceSummary = StoredSpace & {
  accountId: string;
  role: LocalSpaceRole;
  accountReadTo: number | null;
  access: SpaceAccess;
  /** A `lost` hold is always refused as `not-a-member`. */
  refusal: SpaceRefusal | null;
  /** Members in the verified roster, the Owner included; above 1 the Space is shared. */
  memberCount: number;
  /** Kept Pages whose unsent edits this Account can still export after an erasure or revert (N13). */
  refusedNoteCount: number;
  /** Whether Space tree or name edits were dropped after another Account's revert. */
  hasRevertedSpaceChanges: boolean;
  folderCount: number;
  noteCount: number;
};

export type CreateSpaceInput = {
  id: string;
  accountId: string;
  serverOrigin: string;
  role?: LocalSpaceRole;
  name: string;
  color?: string | null;
  icon?: string | null;
  now?: number;
};

export type EnsureRemoteSpaceInput = {
  id: string;
  accountId: string;
  serverOrigin: string;
  /** Left out, a new hold starts as `reader` and an existing one keeps its role until its log is replayed. */
  role?: LocalSpaceRole;
  now?: number;
};

export type SpacesStore = {
  create(input: CreateSpaceInput): Promise<StoredSpace>;
  ensureRemote(input: EnsureRemoteSpaceInput): Promise<StoredSpace>;
  get(spaceId: string): Promise<StoredSpace | undefined>;
  attachAccount(accountId: string, spaceId: string, role: LocalSpaceRole): Promise<void>;
  /**
   * Drops the Account's local hold on the Space, with its unsent changes and pending uploads, and the whole local
   * Space once no Account holds it. The caller deletes the files the result names.
   */
  detachAccount(accountId: string, spaceId: string): Promise<DroppedFiles>;
  /** Every Space with a local copy on this Device. */
  listIds(): Promise<string[]>;
  listForAccount(accountId: string): Promise<AccountSpaceSummary[]>;
  getForAccount(accountId: string, spaceId: string): Promise<AccountSpaceSummary | undefined>;
  /**
   * Moves the Account's hold to `access`, answering whether it changed. Losing a Space refuses its edits as
   * `not-a-member`; leaving `lost` clears that refusal, while `live` and `held` keep a `read-only` one.
   */
  setAccess(accountId: string, spaceId: string, access: SpaceAccess): Promise<boolean>;
  /** Marks or clears a `read-only` refusal of the Account's unsent edits; a `lost` hold keeps its own. */
  setRefusal(accountId: string, spaceId: string, refusal: "read-only" | null): Promise<boolean>;
  /** Every Account on this Device holding the Space, and whether its roster names anyone besides the Owner. */
  listHolders(spaceId: string): Promise<{ shared: boolean; holders: SpaceHolder[] }>;
  updateNameAndLook(accountId: string, spaceId: string, change: Partial<NameAndLook>, now?: number): Promise<boolean>;
  applyRemoteNameUpdate(spaceId: string, update: Uint8Array, now?: number): Promise<NameAndLook>;
  setReadTo(spaceId: string, readTo: number, accountId?: string): Promise<void>;
  readDocumentState(spaceId: string, document: string): Promise<{ state: Uint8Array; readTo: number } | undefined>;
  /** Reads `document`'s state for a checkpoint only when no local Account has unsent or refused edits to it (N17). */
  readCheckpointState(spaceId: string, document: string): Promise<{ state: Uint8Array; readTo: number } | undefined>;
};

export function createSpacesStore(driver: SqlDriver): SpacesStore {
  return {
    async create(input) {
      const now = input.now ?? Date.now();
      const role = input.role ?? "owner";
      const doc = new SpaceNameAndLook(emptyNameAndLook);
      let nameDelta: Uint8Array | undefined;
      let nameState: Uint8Array;
      let look: NameAndLook;
      try {
        nameDelta = doc.update({
          name: input.name,
          color: input.color ?? null,
          icon: input.icon ?? null,
        });
        nameState = doc.state;
        look = doc.value;
      } finally {
        doc.destroy();
      }

      return driver.transaction(async (tx) => {
        const existing = await tx.query(`select id from spaces where id = ?`, [input.id]);
        if (existing.length === 0) {
          await tx.execute(
            `insert into spaces (id, server_origin, tree_state, name_state, name, color, icon,
                                 read_to, created_at, updated_at)
             values (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
            [input.id, input.serverOrigin, emptyTreeState, nameState, look.name, look.color, look.icon, now, now],
          );
          if (nameDelta !== undefined) {
            await enqueueChangeTx(tx, input.accountId, input.id, nameDocument, nameDelta, 0, now);
          }
        }
        await tx.execute(
          `insert into account_spaces (account_id, space_id, role)
           values (?, ?, ?)
           on conflict (account_id, space_id) do update set role = excluded.role`,
          [input.accountId, input.id, role],
        );
        if (existing.length === 0) await seedOwnerTx(tx, input.id, input.accountId);
        const rows = await tx.query(
          `select id, server_origin, name, color, icon, read_to, created_at, updated_at from spaces where id = ?`,
          [input.id],
        );
        const saved = rows[0];
        if (!saved) throw new Error(`Space missing after create: ${input.id}`);
        return toStoredSpace(saved);
      });
    },

    async ensureRemote(input) {
      const now = input.now ?? Date.now();
      return driver.transaction(async (tx) => {
        await tx.execute(
          `insert into spaces (id, server_origin, tree_state, name_state, name, color, icon,
                               read_to, created_at, updated_at)
           values (?, ?, ?, ?, '', null, null, 0, ?, ?)
           on conflict (id) do nothing`,
          [input.id, input.serverOrigin, emptyTreeState, emptyNameAndLook, now, now],
        );
        await tx.execute(
          input.role === undefined
            ? `insert into account_spaces (account_id, space_id, role)
               values (
                 ?, ?,
                 coalesce(
                   (select m.role from space_members m
                    join accounts acc on acc.id = ?
                    where m.space_id = ? and m.user_id = acc.user_id),
                   'reader'
                 )
               )
               on conflict (account_id, space_id) do nothing`
            : `insert into account_spaces (account_id, space_id, role) values (?, ?, ?)
               on conflict (account_id, space_id) do update set role = excluded.role`,
          input.role === undefined
            ? [input.accountId, input.id, input.accountId, input.id]
            : [input.accountId, input.id, input.role],
        );
        const rows = await tx.query(
          `select id, server_origin, name, color, icon, read_to, created_at, updated_at from spaces where id = ?`,
          [input.id],
        );
        const saved = rows[0];
        if (!saved) throw new Error(`Space missing after ensureRemote: ${input.id}`);
        return toStoredSpace(saved);
      });
    },

    async get(spaceId) {
      const rows = await driver.query(
        `select id, server_origin, name, color, icon, read_to, created_at, updated_at from spaces where id = ?`,
        [spaceId],
      );
      return rows[0] ? toStoredSpace(rows[0]) : undefined;
    },

    async attachAccount(accountId, spaceId, role) {
      await driver.execute(
        `insert into account_spaces (account_id, space_id, role)
         values (?, ?, ?)
         on conflict (account_id, space_id) do update set role = excluded.role`,
        [accountId, spaceId, role],
      );
    },

    async detachAccount(accountId, spaceId) {
      return driver.transaction((tx) => detachAccountTx(tx, accountId, spaceId));
    },

    async listIds() {
      const rows = await driver.query(`select id from spaces`);
      return rows.map((row) => stringCol(row, "id"));
    },

    async listForAccount(accountId) {
      const rows = await driver.query(`${summarySelect} where a.account_id = ? order by s.created_at asc, s.id asc`, [
        accountId,
      ]);
      return rows.map(toAccountSpaceSummary);
    },

    async getForAccount(accountId, spaceId) {
      const rows = await driver.query(`${summarySelect} where a.account_id = ? and a.space_id = ?`, [
        accountId,
        spaceId,
      ]);
      return rows[0] ? toAccountSpaceSummary(rows[0]) : undefined;
    },

    async setAccess(accountId, spaceId, access) {
      return driver.transaction(async (tx) => {
        const rows = await tx.query(`select access from account_spaces where account_id = ? and space_id = ?`, [
          accountId,
          spaceId,
        ]);
        const row = rows[0];
        if (row === undefined || stringCol(row, "access") === access) return false;
        await tx.execute(
          `update account_spaces
           set access = ?,
               refusal = case when ? = 'lost' then 'not-a-member'
                              when refusal = 'read-only' then 'read-only'
                              else null end
           where account_id = ? and space_id = ?`,
          [access, access, accountId, spaceId],
        );
        return true;
      });
    },

    async setRefusal(accountId, spaceId, refusal) {
      return driver.transaction(async (tx) => {
        const rows = await tx.query(
          `select refusal from account_spaces where account_id = ? and space_id = ? and access != 'lost'`,
          [accountId, spaceId],
        );
        const row = rows[0];
        if (row === undefined || nullableStringCol(row, "refusal") === refusal) return false;
        await tx.execute(`update account_spaces set refusal = ? where account_id = ? and space_id = ?`, [
          refusal,
          accountId,
          spaceId,
        ]);
        return true;
      });
    },

    async listHolders(spaceId) {
      const rows = await driver.query(
        `select a.account_id, acc.last_synced_at, a.access, a.role,
                (select count(*) from space_members m where m.space_id = a.space_id) as member_count
         from account_spaces a
         join accounts acc on acc.id = a.account_id
         where a.space_id = ?
         order by a.account_id`,
        [spaceId],
      );
      return {
        shared: rows.some((row) => numberCol(row, "member_count") > 1),
        holders: rows.map((row) => ({
          accountId: stringCol(row, "account_id"),
          lastSyncedAt: nullableNumberCol(row, "last_synced_at"),
          access: accessOf(stringCol(row, "access")),
          role: roleCol(row, "role"),
        })),
      };
    },

    async updateNameAndLook(accountId, spaceId, change, now = Date.now()) {
      return driver.transaction(async (tx) => {
        const rows = await tx.query(`select name_state, read_to from spaces where id = ?`, [spaceId]);
        const row = rows[0];
        if (!row) throw new Error(`Space not found: ${spaceId}`);

        const doc = new SpaceNameAndLook(bytesCol(row, "name_state"));
        try {
          const delta = doc.update(change);
          if (delta === undefined) return false;
          const look = doc.value;
          await tx.execute(
            `update spaces set name_state = ?, name = ?, color = ?, icon = ?, updated_at = ? where id = ?`,
            [doc.state, look.name, look.color, look.icon, now, spaceId],
          );
          await enqueueChangeTx(tx, accountId, spaceId, nameDocument, delta, numberCol(row, "read_to"), now);
          return true;
        } finally {
          doc.destroy();
        }
      });
    },

    async applyRemoteNameUpdate(spaceId, update, now = Date.now()) {
      return driver.transaction(async (tx) => {
        const rows = await tx.query(`select name_state from spaces where id = ?`, [spaceId]);
        const row = rows[0];
        if (!row) throw new Error(`Space not found: ${spaceId}`);

        const doc = new SpaceNameAndLook(bytesCol(row, "name_state"));
        try {
          doc.apply(update);
          const look = doc.value;
          await tx.execute(
            `update spaces set name_state = ?, name = ?, color = ?, icon = ?, updated_at = ? where id = ?`,
            [doc.state, look.name, look.color, look.icon, now, spaceId],
          );
          return look;
        } finally {
          doc.destroy();
        }
      });
    },

    async setReadTo(spaceId, readTo, accountId) {
      await driver.transaction(async (tx) => {
        await tx.execute(`update spaces set read_to = max(read_to, ?) where id = ?`, [readTo, spaceId]);
        if (accountId !== undefined) {
          await tx.execute(
            `update account_spaces set read_to = max(coalesce(read_to, 0), ?) where account_id = ? and space_id = ?`,
            [readTo, accountId, spaceId],
          );
        }
      });
    },

    async readDocumentState(spaceId, document) {
      return driver.transaction((tx) => readDocumentStateTx(tx, spaceId, document));
    },

    async readCheckpointState(spaceId, document) {
      return driver.transaction(async (tx) => {
        const pending = await tx.query(`select 1 as found from outbox where space_id = ? and document = ? limit 1`, [
          spaceId,
          document,
        ]);
        if (pending.length > 0) return undefined;
        return readDocumentStateTx(tx, spaceId, document);
      });
    },
  };
}

/** Drops one Account's hold on `spaceId`, and the whole Space once no Account holds it. */
export async function detachAccountTx(tx: SqlConnection, accountId: string, spaceId: string): Promise<DroppedFiles> {
  const pending = await tx.query(`select space_id, id from attachments where account_id = ? and space_id = ?`, [
    accountId,
    spaceId,
  ]);
  await tx.execute(`delete from attachments where account_id = ? and space_id = ?`, [accountId, spaceId]);
  await tx.execute(`delete from outbox where account_id = ? and space_id = ?`, [accountId, spaceId]);
  await dropAccountCommentsTx(tx, spaceId, accountId);
  await dropAccountVersionsTx(tx, spaceId, accountId);
  await tx.execute(`delete from refused_notes where account_id = ? and space_id = ?`, [accountId, spaceId]);
  await tx.execute(`delete from reverted_space_changes where account_id = ? and space_id = ?`, [accountId, spaceId]);
  await tx.execute(`delete from account_spaces where account_id = ? and space_id = ?`, [accountId, spaceId]);
  const remaining = await tx.query(`select 1 as ok from account_spaces where space_id = ? limit 1`, [spaceId]);
  if (remaining.length > 0) return { spaceIds: [], attachments: pending.map(toAttachmentFile) };
  await tx.execute(`delete from spaces where id = ?`, [spaceId]);
  return { spaceIds: [spaceId], attachments: [] };
}

async function readDocumentStateTx(
  tx: SqlConnection,
  spaceId: string,
  document: string,
): Promise<{ state: Uint8Array; readTo: number } | undefined> {
  const spaceRows = await tx.query(`select tree_state, name_state, read_to from spaces where id = ?`, [spaceId]);
  const spaceRow = spaceRows[0];
  if (!spaceRow) return undefined;
  const readTo = numberCol(spaceRow, "read_to");
  if (document === treeDocument) return { state: bytesCol(spaceRow, "tree_state"), readTo };
  if (document === nameDocument) return { state: bytesCol(spaceRow, "name_state"), readTo };
  const noteRows = await tx.query(`select state, erased from notes where space_id = ? and id = ?`, [spaceId, document]);
  const noteRow = noteRows[0];
  if (!noteRow || boolCol(noteRow, "erased")) return undefined;
  const state = nullableBytesCol(noteRow, "state");
  return state === null ? undefined : { state, readTo };
}

function toStoredSpace(row: SqlRow): StoredSpace {
  return {
    id: stringCol(row, "id"),
    serverOrigin: stringCol(row, "server_origin"),
    name: stringCol(row, "name"),
    color: nullableStringCol(row, "color"),
    icon: nullableStringCol(row, "icon"),
    readTo: numberCol(row, "read_to"),
    createdAt: numberCol(row, "created_at"),
    updatedAt: numberCol(row, "updated_at"),
  };
}

const summarySelect = `select
    s.id, s.server_origin, s.name, s.color, s.icon, s.read_to, s.created_at, s.updated_at,
    a.account_id, a.role, a.read_to as account_read_to, a.access, a.refusal,
    (select count(*) from space_members m where m.space_id = s.id) as member_count,
    (select count(*) from refused_notes r
     where r.account_id = a.account_id and r.space_id = s.id) as refused_note_count,
    exists (select 1 from reverted_space_changes rc
            where rc.account_id = a.account_id and rc.space_id = s.id) as has_reverted_space_changes,
    (select count(*) from folders f where f.space_id = s.id and f.deleted_at is null) as folder_count,
    (select count(*) from notes n
     where n.space_id = s.id and n.deleted_at is null and n.erased = 0) as note_count
  from account_spaces a
  join spaces s on s.id = a.space_id`;

function accessOf(text: string): SpaceAccess {
  if (text !== "live" && text !== "held" && text !== "lost") throw new Error(`Invalid space access: ${text}`);
  return text;
}

function toAccountSpaceSummary(row: SqlRow): AccountSpaceSummary {
  return {
    ...toStoredSpace(row),
    accountId: stringCol(row, "account_id"),
    role: roleCol(row, "role"),
    accountReadTo: nullableNumberCol(row, "account_read_to"),
    access: accessOf(stringCol(row, "access")),
    refusal: refusalCol(row, "refusal"),
    memberCount: numberCol(row, "member_count"),
    refusedNoteCount: numberCol(row, "refused_note_count"),
    hasRevertedSpaceChanges: boolCol(row, "has_reverted_space_changes"),
    folderCount: numberCol(row, "folder_count"),
    noteCount: numberCol(row, "note_count"),
  };
}

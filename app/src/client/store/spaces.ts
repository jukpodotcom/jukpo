// Local Space copies shared across Accounts on the same Device, with SpaceNameAndLook CRDT and SQL catalog counts.
import { nameDocument, treeDocument } from "@jukpo/core/record";
import { emptyNameAndLook, SpaceNameAndLook, type NameAndLook } from "@jukpo/core/space-name";
import { emptyTreeState } from "@jukpo/core/space-tree";
import type { SqlDriver, SqlRow } from "../ports";
import { toAttachmentFile, type DroppedFiles } from "./attachments";
import { enqueueChangeTx } from "./outbox";
import {
  boolCol,
  bytesCol,
  nullableBytesCol,
  nullableNumberCol,
  nullableStringCol,
  numberCol,
  stringCol,
} from "./schema";

export type LocalSpaceRole = "owner" | "editor" | "reader";
export type UnsavedReason = "read-only" | "not-a-member";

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
  unsavedReason: UnsavedReason | null;
  ownerGone: boolean;
  removedAt: number | null;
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
  updateNameAndLook(accountId: string, spaceId: string, change: Partial<NameAndLook>, now?: number): Promise<boolean>;
  applyRemoteNameUpdate(spaceId: string, update: Uint8Array, now?: number): Promise<NameAndLook>;
  setReadTo(spaceId: string, readTo: number, accountId?: string): Promise<void>;
  readDocumentState(spaceId: string, document: string): Promise<{ state: Uint8Array; readTo: number } | undefined>;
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
      const role = input.role ?? "owner";
      return driver.transaction(async (tx) => {
        await tx.execute(
          `insert into spaces (id, server_origin, tree_state, name_state, name, color, icon,
                               read_to, created_at, updated_at)
           values (?, ?, ?, ?, '', null, null, 0, ?, ?)
           on conflict (id) do nothing`,
          [input.id, input.serverOrigin, emptyTreeState, emptyNameAndLook, now, now],
        );
        await tx.execute(
          `insert into account_spaces (account_id, space_id, role)
           values (?, ?, ?)
           on conflict (account_id, space_id) do update set role = excluded.role`,
          [input.accountId, input.id, role],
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
      return driver.transaction(async (tx): Promise<DroppedFiles> => {
        const pending = await tx.query(`select space_id, id from attachments where account_id = ? and space_id = ?`, [
          accountId,
          spaceId,
        ]);
        await tx.execute(`delete from attachments where account_id = ? and space_id = ?`, [accountId, spaceId]);
        await tx.execute(`delete from outbox where account_id = ? and space_id = ?`, [accountId, spaceId]);
        await tx.execute(`delete from account_spaces where account_id = ? and space_id = ?`, [accountId, spaceId]);
        const remaining = await tx.query(`select 1 as ok from account_spaces where space_id = ? limit 1`, [spaceId]);
        if (remaining.length > 0) return { spaceIds: [], attachments: pending.map(toAttachmentFile) };
        await tx.execute(`delete from spaces where id = ?`, [spaceId]);
        return { spaceIds: [spaceId], attachments: [] };
      });
    },

    async listIds() {
      const rows = await driver.query(`select id from spaces`);
      return rows.map((row) => stringCol(row, "id"));
    },

    async listForAccount(accountId) {
      const rows = await driver.query(
        `select
           s.id, s.server_origin, s.name, s.color, s.icon, s.read_to, s.created_at, s.updated_at,
           a.account_id, a.role, a.read_to as account_read_to, a.unsaved_reason, a.owner_gone, a.removed_at,
           (select count(*) from folders f where f.space_id = s.id and f.deleted_at is null) as folder_count,
           (select count(*) from notes n
            where n.space_id = s.id and n.deleted_at is null and n.erased = 0) as note_count
         from account_spaces a
         join spaces s on s.id = a.space_id
         where a.account_id = ?
         order by s.created_at asc, s.id asc`,
        [accountId],
      );
      return rows.map(toAccountSpaceSummary);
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
      return driver.transaction(async (tx) => {
        const spaceRows = await tx.query(`select tree_state, name_state, read_to from spaces where id = ?`, [spaceId]);
        const spaceRow = spaceRows[0];
        if (!spaceRow) return undefined;
        const readTo = numberCol(spaceRow, "read_to");
        if (document === treeDocument) return { state: bytesCol(spaceRow, "tree_state"), readTo };
        if (document === nameDocument) return { state: bytesCol(spaceRow, "name_state"), readTo };
        const noteRows = await tx.query(`select state, erased from notes where space_id = ? and id = ?`, [
          spaceId,
          document,
        ]);
        const noteRow = noteRows[0];
        if (!noteRow || boolCol(noteRow, "erased")) return undefined;
        const state = nullableBytesCol(noteRow, "state");
        return state === null ? undefined : { state, readTo };
      });
    },
  };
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

function toAccountSpaceSummary(row: SqlRow): AccountSpaceSummary {
  const role = stringCol(row, "role");
  if (role !== "owner" && role !== "editor" && role !== "reader") {
    throw new Error(`Invalid space role: ${role}`);
  }
  const unsavedRaw = nullableStringCol(row, "unsaved_reason");
  if (unsavedRaw !== null && unsavedRaw !== "read-only" && unsavedRaw !== "not-a-member") {
    throw new Error(`Invalid unsaved reason: ${unsavedRaw}`);
  }
  return {
    ...toStoredSpace(row),
    accountId: stringCol(row, "account_id"),
    role,
    accountReadTo: nullableNumberCol(row, "account_read_to"),
    unsavedReason: unsavedRaw,
    ownerGone: boolCol(row, "owner_gone"),
    removedAt: nullableNumberCol(row, "removed_at"),
    folderCount: numberCol(row, "folder_count"),
    noteCount: numberCol(row, "note_count"),
  };
}

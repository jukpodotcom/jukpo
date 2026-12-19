// Local Account metadata persistence (server identity, display name, sync timestamps, deletion lease).
import type { SqlDriver, SqlRow } from "../ports";
import { toAttachmentFile, type DroppedFiles } from "./attachments";
import { dropAccountCommentsTx } from "./comments";
import { prepareSharedRevertTx } from "./refused-edits";
import { nullableNumberCol, nullableStringCol, stringCol } from "./schema";

export type StoredAccountRole = "admin" | "user";

export type StoredAccount = {
  id: string;
  serverOrigin: string;
  serverName: string;
  serverHistory: string | null;
  userId: string;
  username: string;
  displayName: string;
  role: StoredAccountRole;
  lastSyncedAt: number | null;
  deletedUntil: string | null;
};

export type UpsertAccountInput = {
  id: string;
  serverOrigin: string;
  serverName: string;
  userId: string;
  username: string;
  displayName: string;
  role: StoredAccountRole;
};

export type AccountsStore = {
  upsert(input: UpsertAccountInput): Promise<StoredAccount>;
  get(id: string): Promise<StoredAccount | undefined>;
  getByServerUser(serverOrigin: string, userId: string): Promise<StoredAccount | undefined>;
  list(): Promise<StoredAccount[]>;
  updateSyncState(
    id: string,
    update: {
      serverName?: string;
      serverHistory?: string | null;
      lastSyncedAt?: number;
      deletedUntil?: string | null;
      displayName?: string;
      role?: StoredAccountRole;
    },
  ): Promise<void>;
  /** Renames the Server for every Account on it. */
  updateServerName(serverOrigin: string, serverName: string): Promise<void>;
  /**
   * Deletes the Account with its unsent changes and pending uploads, and every local Space no other Account holds.
   * The caller deletes the files the result names.
   */
  remove(id: string): Promise<DroppedFiles>;
};

export function createAccountsStore(driver: SqlDriver): AccountsStore {
  return {
    async upsert(input) {
      return driver.transaction(async (tx) => {
        await tx.execute(
          `insert into accounts (id, server_origin, server_name, user_id, username, display_name, role)
           values (?, ?, ?, ?, ?, ?, ?)
           on conflict (server_origin, user_id) do update set
             server_name = excluded.server_name,
             username = excluded.username,
             display_name = excluded.display_name,
             role = excluded.role`,
          [input.id, input.serverOrigin, input.serverName, input.userId, input.username, input.displayName, input.role],
        );
        const rows = await tx.query(
          `select id, server_origin, server_name, server_history, user_id, username, display_name, role,
                  last_synced_at, deleted_until
           from accounts where server_origin = ? and user_id = ?`,
          [input.serverOrigin, input.userId],
        );
        const saved = rows[0];
        if (!saved) throw new Error(`Account missing after upsert: ${input.serverOrigin}/${input.userId}`);
        return toStoredAccount(saved);
      });
    },

    async get(id) {
      const rows = await driver.query(
        `select id, server_origin, server_name, server_history, user_id, username, display_name, role,
                last_synced_at, deleted_until
         from accounts where id = ?`,
        [id],
      );
      return rows[0] ? toStoredAccount(rows[0]) : undefined;
    },

    async getByServerUser(serverOrigin, userId) {
      const rows = await driver.query(
        `select id, server_origin, server_name, server_history, user_id, username, display_name, role,
                last_synced_at, deleted_until
         from accounts where server_origin = ? and user_id = ?`,
        [serverOrigin, userId],
      );
      return rows[0] ? toStoredAccount(rows[0]) : undefined;
    },

    async list() {
      const rows = await driver.query(
        `select id, server_origin, server_name, server_history, user_id, username, display_name, role,
                last_synced_at, deleted_until
         from accounts order by server_origin asc, username asc`,
      );
      return rows.map(toStoredAccount);
    },

    async updateSyncState(id, update) {
      await driver.transaction(async (tx) => {
        if (update.serverName !== undefined) {
          await tx.execute(`update accounts set server_name = ? where id = ?`, [update.serverName, id]);
        }
        if (update.serverHistory !== undefined) {
          await tx.execute(`update accounts set server_history = ? where id = ?`, [update.serverHistory, id]);
        }
        if (update.lastSyncedAt !== undefined) {
          await tx.execute(`update accounts set last_synced_at = ? where id = ?`, [update.lastSyncedAt, id]);
        }
        if (update.deletedUntil !== undefined) {
          await tx.execute(`update accounts set deleted_until = ? where id = ?`, [update.deletedUntil, id]);
        }
        if (update.displayName !== undefined) {
          await tx.execute(`update accounts set display_name = ? where id = ?`, [update.displayName, id]);
        }
        if (update.role !== undefined) {
          await tx.execute(`update accounts set role = ? where id = ?`, [update.role, id]);
        }
      });
    },

    async updateServerName(serverOrigin, serverName) {
      await driver.execute(`update accounts set server_name = ? where server_origin = ?`, [serverName, serverOrigin]);
    },

    async remove(id) {
      return driver.transaction(async (tx): Promise<DroppedFiles> => {
        // Clean comment replies to this Account's unfiled threads BEFORE prepareSharedRevertTx resets confirmed rows.
        const accountSpaces = await tx.query(`select space_id from account_spaces where account_id = ?`, [id]);
        for (const row of accountSpaces) {
          await dropAccountCommentsTx(tx, stringCol(row, "space_id"), id);
        }
        const sharedWithPending = await tx.query(
          `select distinct o.space_id from outbox o
           where o.account_id = ?
             and exists (select 1 from account_spaces a where a.space_id = o.space_id and a.account_id != ?)`,
          [id, id],
        );
        for (const row of sharedWithPending) {
          await prepareSharedRevertTx(tx, id, stringCol(row, "space_id"));
        }
        const pending = await tx.query(`select space_id, id from attachments where account_id = ?`, [id]);
        await tx.execute(`delete from accounts where id = ?`, [id]);
        const orphaned = await tx.query(
          `select id from spaces where not exists (select 1 from account_spaces where space_id = spaces.id)`,
        );
        const spaceIds = orphaned.map((row) => stringCol(row, "id"));
        await tx.execute(
          `delete from spaces where not exists (select 1 from account_spaces where space_id = spaces.id)`,
        );
        const dropped = new Set(spaceIds);
        const attachments = pending.map(toAttachmentFile).filter((file) => !dropped.has(file.spaceId));
        return { spaceIds, attachments };
      });
    },
  };
}

function toStoredAccount(row: SqlRow): StoredAccount {
  const role = stringCol(row, "role");
  if (role !== "admin" && role !== "user") {
    throw new Error(`Invalid account role: ${role}`);
  }
  return {
    id: stringCol(row, "id"),
    serverOrigin: stringCol(row, "server_origin"),
    serverName: stringCol(row, "server_name"),
    serverHistory: nullableStringCol(row, "server_history"),
    userId: stringCol(row, "user_id"),
    username: stringCol(row, "username"),
    displayName: stringCol(row, "display_name"),
    role,
    lastSyncedAt: nullableNumberCol(row, "last_synced_at"),
    deletedUntil: nullableStringCol(row, "deleted_until"),
  };
}

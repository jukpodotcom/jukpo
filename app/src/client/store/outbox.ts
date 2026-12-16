// Transactional outbox queue with 4 MB Yjs update coalescing per (account, space, document).
import { mergeDocumentUpdates } from "@jukpo/core/note-doc";
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { bytesCol, numberCol, stringCol } from "./schema";

export const MAX_OUTBOX_COALESCE_BYTES = 4 * 1024 * 1024;

export type OutboxKind = "change" | "checkpoint";

export type OutboxItem = {
  seq: number;
  accountId: string;
  spaceId: string;
  id: string;
  kind: OutboxKind;
  document: string;
  content: Uint8Array;
  readTo: number;
  createdAt: number;
};

export type OutboxStore = {
  enqueueChange(
    accountId: string,
    spaceId: string,
    document: string,
    delta: Uint8Array,
    readTo: number,
    now?: number,
  ): Promise<string>;
  enqueueCheckpoint(
    accountId: string,
    spaceId: string,
    document: string,
    state: Uint8Array,
    readTo: number,
    now?: number,
  ): Promise<string>;
  listPending(accountId: string, spaceId: string): Promise<OutboxItem[]>;
  acknowledge(ids: readonly string[]): Promise<void>;
  clearForAccountSpace(accountId: string, spaceId: string): Promise<void>;
  countPending(accountId: string, spaceId: string): Promise<number>;
  /** Whether the Account has unsent edits in the Space, which the Server may refuse (N13). */
  hasPendingChanges(accountId: string, spaceId: string): Promise<boolean>;
};

/** Enqueues a `change` inside an active transaction, coalescing into the latest pending entry up to 4 MB. */
export async function enqueueChangeTx(
  tx: SqlConnection,
  accountId: string,
  spaceId: string,
  document: string,
  delta: Uint8Array,
  readTo: number,
  now: number,
): Promise<string> {
  const existingRows = await tx.query(
    `select seq, id, kind, content, read_to from outbox
     where account_id = ? and space_id = ? and document = ?
     order by seq desc limit 1`,
    [accountId, spaceId, document],
  );
  const latest = existingRows[0];
  if (latest && stringCol(latest, "kind") === "change") {
    const existingContent = bytesCol(latest, "content");
    if (existingContent.byteLength + delta.byteLength <= MAX_OUTBOX_COALESCE_BYTES) {
      const merged = mergeDocumentUpdates([existingContent, delta]);
      if (merged.byteLength <= MAX_OUTBOX_COALESCE_BYTES) {
        const nextId = crypto.randomUUID();
        const nextReadTo = Math.max(numberCol(latest, "read_to"), readTo);
        await tx.execute(`update outbox set id = ?, content = ?, read_to = ?, created_at = ? where seq = ?`, [
          nextId,
          merged,
          nextReadTo,
          now,
          numberCol(latest, "seq"),
        ]);
        return nextId;
      }
    }
  }

  const id = crypto.randomUUID();
  await tx.execute(
    `insert into outbox (account_id, space_id, id, kind, document, content, read_to, created_at)
     values (?, ?, ?, 'change', ?, ?, ?, ?)`,
    [accountId, spaceId, id, document, delta, readTo, now],
  );
  return id;
}

export function createOutboxStore(driver: SqlDriver): OutboxStore {
  return {
    enqueueChange(accountId, spaceId, document, delta, readTo, now = Date.now()) {
      return driver.transaction((tx) => enqueueChangeTx(tx, accountId, spaceId, document, delta, readTo, now));
    },

    async enqueueCheckpoint(accountId, spaceId, document, state, readTo, now = Date.now()) {
      const id = crypto.randomUUID();
      await driver.execute(
        `insert into outbox (account_id, space_id, id, kind, document, content, read_to, created_at)
         values (?, ?, ?, 'checkpoint', ?, ?, ?, ?)`,
        [accountId, spaceId, id, document, state, readTo, now],
      );
      return id;
    },

    async listPending(accountId, spaceId) {
      const rows = await driver.query(
        `select seq, account_id, space_id, id, kind, document, content, read_to, created_at
         from outbox
         where account_id = ? and space_id = ?
         order by seq asc`,
        [accountId, spaceId],
      );
      return rows.map(toOutboxItem);
    },

    async acknowledge(ids) {
      if (ids.length === 0) return;
      await driver.transaction(async (tx) => {
        for (const id of ids) {
          await tx.execute(`delete from outbox where id = ?`, [id]);
        }
      });
    },

    async clearForAccountSpace(accountId, spaceId) {
      await driver.execute(`delete from outbox where account_id = ? and space_id = ?`, [accountId, spaceId]);
    },

    async countPending(accountId, spaceId) {
      const rows = await driver.query(`select count(*) as total from outbox where account_id = ? and space_id = ?`, [
        accountId,
        spaceId,
      ]);
      return rows[0] ? numberCol(rows[0], "total") : 0;
    },

    async hasPendingChanges(accountId, spaceId) {
      const rows = await driver.query(
        `select 1 as found from outbox where account_id = ? and space_id = ? and kind = 'change' limit 1`,
        [accountId, spaceId],
      );
      return rows.length > 0;
    },
  };
}

function toOutboxItem(row: SqlRow): OutboxItem {
  const kind = stringCol(row, "kind");
  if (kind !== "change" && kind !== "checkpoint") {
    throw new Error(`Invalid outbox kind: ${kind}`);
  }
  return {
    seq: numberCol(row, "seq"),
    accountId: stringCol(row, "account_id"),
    spaceId: stringCol(row, "space_id"),
    id: stringCol(row, "id"),
    kind,
    document: stringCol(row, "document"),
    content: bytesCol(row, "content"),
    readTo: numberCol(row, "read_to"),
    createdAt: numberCol(row, "created_at"),
  };
}

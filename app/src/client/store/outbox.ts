// Transactional outbox queue with 4 MB Yjs update coalescing per (account, space, document).
import { mergeDocumentUpdates } from "@jukpo/core/note-doc";
import { treeDocument } from "@jukpo/core/record";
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
  /** Pending items across every local Account in `spaceId`, in causal `seq` order. */
  listAllPending(spaceId: string): Promise<OutboxItem[]>;
  /**
   * Pending items `accountId` may send now: nothing while a revert pull is still pending on `spaceId`, and no document
   * item behind an earlier pending item of another local Account for the same document.
   */
  listSendable(accountId: string, spaceId: string): Promise<OutboxItem[]>;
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
    `select seq, account_id, id, kind, content, read_to from outbox
     where space_id = ? and document = ?
     order by seq desc limit 1`,
    [spaceId, document],
  );
  const latest = existingRows[0];
  if (latest && stringCol(latest, "account_id") === accountId && stringCol(latest, "kind") === "change") {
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

    async listAllPending(spaceId) {
      const rows = await driver.query(
        `select seq, account_id, space_id, id, kind, document, content, read_to, created_at
         from outbox
         where space_id = ?
         order by seq asc`,
        [spaceId],
      );
      return rows.map(toOutboxItem);
    },

    async listSendable(accountId, spaceId) {
      const rows = await driver.query(
        `select o.seq, o.account_id, o.space_id, o.id, o.kind, o.document, o.content, o.read_to, o.created_at
         from outbox o
         where o.account_id = ? and o.space_id = ?
           and not exists (select 1 from pending_reverts pr where pr.space_id = o.space_id)
           and not exists (
             select 1 from outbox earlier
             where earlier.space_id = o.space_id
               and earlier.document = o.document
               and earlier.account_id != o.account_id
               and earlier.seq < o.seq
           )
         order by o.seq asc`,
        [accountId, spaceId],
      );
      return rows.map(toOutboxItem);
    },

    async acknowledge(ids) {
      if (ids.length === 0) return;
      await driver.transaction(async (tx) => {
        const treeScopes = new Map<string, { accountId: string; spaceId: string }>();
        for (const id of ids) {
          const [row] = await tx.query(`select account_id, space_id, document from outbox where id = ?`, [id]);
          if (row !== undefined && stringCol(row, "document") === treeDocument) {
            const accountId = stringCol(row, "account_id");
            const spaceId = stringCol(row, "space_id");
            treeScopes.set(`${accountId}\n${spaceId}`, { accountId, spaceId });
          }
          await tx.execute(`delete from outbox where id = ?`, [id]);
        }
        for (const { accountId, spaceId } of treeScopes.values()) {
          const remaining = await tx.query(
            `select 1 as found from outbox where account_id = ? and space_id = ? and document = ? limit 1`,
            [accountId, spaceId, treeDocument],
          );
          if (remaining.length === 0) {
            await tx.execute(`update notes set unfiled_by = null where space_id = ? and unfiled_by = ?`, [
              spaceId,
              accountId,
            ]);
          }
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

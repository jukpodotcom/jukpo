// Local numbered membership log entries per Space, stored verbatim as signed bytes and signatures.
import type { SqlDriver, SqlRow } from "../ports";
import { bytesCol, numberCol } from "./schema";

export type StoredMembershipEntry = {
  number: number;
  entry: Uint8Array;
  signature: Uint8Array;
};

export type MembershipStore = {
  append(spaceId: string, entries: readonly StoredMembershipEntry[]): Promise<void>;
  list(spaceId: string): Promise<StoredMembershipEntry[]>;
  latestNumber(spaceId: string): Promise<number>;
};

export function createMembershipStore(driver: SqlDriver): MembershipStore {
  return {
    async append(spaceId, entries) {
      if (entries.length === 0) return;
      await driver.transaction(async (tx) => {
        for (const item of entries) {
          await tx.execute(
            `insert into membership (space_id, number, entry, signature)
             values (?, ?, ?, ?)
             on conflict (space_id, number) do nothing`,
            [spaceId, item.number, item.entry, item.signature],
          );
        }
      });
    },

    async list(spaceId) {
      const rows = await driver.query(
        `select number, entry, signature from membership where space_id = ? order by number asc`,
        [spaceId],
      );
      return rows.map(toStoredEntry);
    },

    async latestNumber(spaceId) {
      const rows = await driver.query(`select coalesce(max(number), 0) as latest from membership where space_id = ?`, [
        spaceId,
      ]);
      return rows[0] ? numberCol(rows[0], "latest") : 0;
    },
  };
}

function toStoredEntry(row: SqlRow): StoredMembershipEntry {
  return {
    number: numberCol(row, "number"),
    entry: bytesCol(row, "entry"),
    signature: bytesCol(row, "signature"),
  };
}

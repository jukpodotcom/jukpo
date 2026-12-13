import { describe, expect, it } from "vitest";
import { createMobileSqlDriver, type CapacitorSqliteLike } from "./sql-driver";

function makeFakePlugin() {
  const calls: string[] = [];
  let lastValues: unknown[] = [];
  let queryRows: Record<string, unknown>[] = [];
  let failOnStatement: string | undefined;

  const plugin: CapacitorSqliteLike = {
    async createConnection({ database }) {
      calls.push(`createConnection:${database}`);
    },
    async open({ database }) {
      calls.push(`open:${database}`);
    },
    async close({ database }) {
      calls.push(`close:${database}`);
    },
    async closeConnection({ database }) {
      calls.push(`closeConnection:${database}`);
    },
    async run({ statement, values, transaction }) {
      calls.push(`run:${statement}:tx=${String(transaction)}`);
      lastValues = values ?? [];
      if (failOnStatement && statement?.includes(failOnStatement)) {
        throw new Error("simulated failure");
      }
      return { changes: { changes: 1 } };
    },
    async query({ statement, values }) {
      calls.push(`query:${statement}`);
      lastValues = values ?? [];
      return { values: queryRows };
    },
    async beginTransaction() {
      calls.push("begin");
      return { changes: { changes: 0 } };
    },
    async commitTransaction() {
      calls.push("commit");
      return { changes: { changes: 0 } };
    },
    async rollbackTransaction() {
      calls.push("rollback");
      return { changes: { changes: 0 } };
    },
  };

  return {
    plugin,
    calls,
    getLastValues: () => lastValues,
    setQueryRows: (rows: Record<string, unknown>[]) => {
      queryRows = rows;
    },
    setFailOnStatement: (pattern: string | undefined) => {
      failOnStatement = pattern;
    },
  };
}

describe("createMobileSqlDriver", () => {
  it("opens lazily with foreign_keys=ON, converts blobs, and manages transactions", async () => {
    const fake = makeFakePlugin();
    const driver = createMobileSqlDriver("jukpo-mobile", fake.plugin);

    await driver.execute("insert into t values (?)", [new Uint8Array([10, 20, 30])]);
    expect(fake.getLastValues()).toEqual([[10, 20, 30]]);
    expect(fake.calls).toEqual([
      "createConnection:jukpo-mobile",
      "open:jukpo-mobile",
      "run:PRAGMA foreign_keys = ON;:tx=false",
      "run:insert into t values (?):tx=true",
    ]);

    fake.setQueryRows([{ id: "n1", state: [1, 2, 3], deleted_at: null }]);
    const rows = await driver.query("select id, state, deleted_at from t");
    expect(rows).toEqual([{ id: "n1", state: new Uint8Array([1, 2, 3]), deleted_at: null }]);

    // Transaction uses transaction:false for inner run calls and commits cleanly.
    fake.calls.length = 0;
    await driver.transaction(async (tx) => {
      await tx.execute("insert into a values (1)");
      await tx.execute("insert into b values (2)");
    });
    expect(fake.calls).toEqual([
      "begin",
      "run:insert into a values (1):tx=false",
      "run:insert into b values (2):tx=false",
      "commit",
    ]);

    // Failed transaction rolls back.
    fake.calls.length = 0;
    fake.setFailOnStatement("insert into bad");
    await expect(
      driver.transaction(async (tx) => {
        await tx.execute("insert into bad values (1)");
      }),
    ).rejects.toThrow("simulated failure");
    expect(fake.calls).toEqual(["begin", "run:insert into bad values (1):tx=false", "rollback"]);

    fake.calls.length = 0;
    await driver.close();
    expect(fake.calls).toEqual(["close:jukpo-mobile", "closeConnection:jukpo-mobile"]);
    await expect(driver.query("select 1")).rejects.toThrow("closed");
  });
});

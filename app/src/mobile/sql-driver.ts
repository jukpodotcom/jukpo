// Mobile SqlDriver backed by @capacitor-community/sqlite with serialized transactions and Uint8Array normalization.
import { CapacitorSQLite, type CapacitorSQLitePlugin } from "@capacitor-community/sqlite";
import type { SqlConnection, SqlDriver, SqlParam, SqlRow } from "../client/ports";

export type CapacitorSqliteLike = Pick<
  CapacitorSQLitePlugin,
  | "createConnection"
  | "open"
  | "close"
  | "closeConnection"
  | "run"
  | "query"
  | "beginTransaction"
  | "commitTransaction"
  | "rollbackTransaction"
>;

export function createMobileSqlDriver(database = "jukpo", plugin: CapacitorSqliteLike = CapacitorSQLite): SqlDriver {
  let opened: Promise<void> | undefined;
  let queue: Promise<void> = Promise.resolve();
  let closed = false;

  const ensureOpen = (): Promise<void> => {
    if (closed) return Promise.reject(new Error("SQLite driver is closed."));
    opened ??= (async () => {
      let connected = false;
      try {
        await plugin.createConnection({
          database,
          encrypted: false,
          mode: "no-encryption",
          version: 1,
          readonly: false,
        });
        connected = true;
        await plugin.open({ database, readonly: false });
        await plugin.run({
          database,
          statement: "PRAGMA foreign_keys = ON;",
          values: [],
          transaction: false,
        });
      } catch (error: unknown) {
        opened = undefined;
        if (connected) {
          await plugin.closeConnection({ database }).catch(() => {});
        }
        throw error;
      }
    })();
    return opened;
  };

  const serialized = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const runExecute = async (sql: string, params: readonly SqlParam[] = [], inTransaction: boolean): Promise<void> => {
    await ensureOpen();
    await plugin.run({
      database,
      statement: sql,
      values: encodeParams(params),
      transaction: !inTransaction,
    });
  };

  const runQuery = async (sql: string, params: readonly SqlParam[] = []): Promise<SqlRow[]> => {
    await ensureOpen();
    const res = await plugin.query({
      database,
      statement: sql,
      values: encodeParams(params),
    });
    return (res.values ?? []).map(decodeRow);
  };

  return {
    execute(sql, params) {
      return serialized(() => runExecute(sql, params, false));
    },
    query(sql, params) {
      return serialized(() => runQuery(sql, params));
    },
    transaction<T>(fn: (tx: SqlConnection) => Promise<T>): Promise<T> {
      return serialized(async () => {
        await ensureOpen();
        let active = true;
        const tx: SqlConnection = {
          execute(sql, params) {
            if (!active) return Promise.reject(new Error("SQLite transaction is no longer active."));
            return runExecute(sql, params, true);
          },
          query(sql, params) {
            if (!active) return Promise.reject(new Error("SQLite transaction is no longer active."));
            return runQuery(sql, params);
          },
        };
        await plugin.beginTransaction({ database });
        try {
          const result = await fn(tx);
          await plugin.commitTransaction({ database });
          return result;
        } catch (error: unknown) {
          try {
            await plugin.rollbackTransaction({ database });
          } catch {
            // Preserve the original error if rollback itself fails.
          }
          throw error;
        } finally {
          active = false;
        }
      });
    },
    close() {
      return serialized(async () => {
        if (closed) return;
        closed = true;
        if (opened === undefined) return;
        await opened.catch(() => {});
        try {
          await plugin.close({ database });
        } finally {
          await plugin.closeConnection({ database });
        }
      });
    },
  };
}

function encodeParams(params: readonly SqlParam[]): unknown[] {
  return params.map((value) => (value instanceof Uint8Array ? Array.from(value) : value));
}

function decodeRow(raw: unknown): SqlRow {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Expected SQLite row object.");
  }
  const row: SqlRow = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === null || typeof value === "string" || typeof value === "number" || value instanceof Uint8Array) {
      row[key] = value;
    } else if (Array.isArray(value) && value.every((item): item is number => typeof item === "number")) {
      row[key] = Uint8Array.from(value);
    } else {
      throw new Error(`Unsupported SQLite column type for ${key}: ${typeof value}`);
    }
  }
  return row;
}

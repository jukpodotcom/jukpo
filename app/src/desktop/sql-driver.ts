// Desktop SqlDriver backed by Node's built-in node:sqlite (DatabaseSync) with serialized async transactions.
import { DatabaseSync } from "node:sqlite";
import type { SqlConnection, SqlDriver, SqlParam, SqlRow } from "../client/ports";

export function createDesktopSqlDriver(filePath: string): SqlDriver {
  const db = new DatabaseSync(filePath);
  db.exec("PRAGMA foreign_keys = ON;");
  if (filePath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }

  let queue: Promise<void> = Promise.resolve();
  let closed = false;

  const ensureOpen = () => {
    if (closed) throw new Error("SQLite driver is closed.");
  };

  const runExecute = (sql: string, params: readonly SqlParam[] = []): void => {
    ensureOpen();
    if (params.length === 0 && sql.includes(";")) {
      db.exec(sql);
      return;
    }
    const stmt = db.prepare(sql);
    stmt.run(...params);
  };

  const runQuery = (sql: string, params: readonly SqlParam[] = []): SqlRow[] => {
    ensureOpen();
    const stmt = db.prepare(sql);
    const rows = stmt.all(...params);
    return rows.map(toSqlRow);
  };

  const serialized = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  return {
    execute(sql, params) {
      return serialized(async () => runExecute(sql, params));
    },
    query(sql, params) {
      return serialized(async () => runQuery(sql, params));
    },
    transaction<T>(fn: (tx: SqlConnection) => Promise<T>): Promise<T> {
      return serialized(async () => {
        ensureOpen();
        let active = true;
        const tx: SqlConnection = {
          async execute(sql, params) {
            if (!active) throw new Error("SQLite transaction is no longer active.");
            runExecute(sql, params);
          },
          async query(sql, params) {
            if (!active) throw new Error("SQLite transaction is no longer active.");
            return runQuery(sql, params);
          },
        };
        db.exec("BEGIN IMMEDIATE");
        try {
          const result = await fn(tx);
          db.exec("COMMIT");
          return result;
        } catch (error: unknown) {
          try {
            db.exec("ROLLBACK");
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
        db.close();
      });
    },
  };
}

function toSqlRow(raw: unknown): SqlRow {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Expected SQLite row object.");
  }
  const row: SqlRow = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === null || typeof value === "string" || typeof value === "number" || value instanceof Uint8Array) {
      row[key] = value;
    } else if (typeof value === "bigint") {
      row[key] = Number(value);
    } else {
      throw new Error(`Unsupported SQLite column type for ${key}: ${typeof value}`);
    }
  }
  return row;
}

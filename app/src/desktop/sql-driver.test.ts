import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createDesktopSqlDriver } from "./sql-driver";

describe("createDesktopSqlDriver", () => {
  it("executes statements, round-trips blobs, enforces foreign keys, and rolls back failed transactions", async () => {
    const driver = createDesktopSqlDriver(":memory:");
    try {
      await driver.execute(`create table parents (id text primary key, data blob not null) strict`);
      await driver.execute(
        `create table children (id text primary key,
                                parent_id text not null references parents (id) on delete cascade) strict`,
      );

      const bytes = new Uint8Array([1, 2, 3, 255]);
      await driver.execute(`insert into parents (id, data) values (?, ?)`, ["p1", bytes]);
      await driver.execute(`insert into children (id, parent_id) values (?, ?)`, ["c1", "p1"]);

      const rows = await driver.query(`select id, data from parents where id = ?`, ["p1"]);
      expect(rows).toEqual([{ id: "p1", data: bytes }]);

      // Foreign key violation fails.
      await expect(
        driver.execute(`insert into children (id, parent_id) values (?, ?)`, ["c2", "missing"]),
      ).rejects.toThrow();

      // Failed transaction rolls back atomically.
      await expect(
        driver.transaction(async (tx) => {
          await tx.execute(`insert into parents (id, data) values (?, ?)`, ["p2", new Uint8Array([9])]);
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");

      expect(await driver.query(`select id from parents where id = ?`, ["p2"])).toEqual([]);

      // Concurrent transactions serialize cleanly without nested-transaction errors.
      await Promise.all([
        driver.transaction(async (tx) => {
          await tx.execute(`insert into parents (id, data) values (?, ?)`, ["p3", new Uint8Array([3])]);
        }),
        driver.transaction(async (tx) => {
          await tx.execute(`insert into parents (id, data) values (?, ?)`, ["p4", new Uint8Array([4])]);
        }),
      ]);
      const all = await driver.query(`select id from parents order by id asc`);
      expect(all.map((r) => r.id)).toEqual(["p1", "p3", "p4"]);

      // A leaked tx connection cannot be used after its transaction ends.
      let leaked: Parameters<Parameters<typeof driver.transaction>[0]>[0] | undefined;
      await driver.transaction(async (tx) => {
        leaked = tx;
      });
      await expect(leaked?.query(`select 1`)).rejects.toThrow("no longer active");
    } finally {
      await driver.close();
    }

    await expect(driver.query(`select 1`)).rejects.toThrow("closed");
  });

  it("persists data to disk in WAL mode across restarts", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "jukpo-sqlite-"));
    const dbPath = path.join(dir, "jukpo.sqlite");
    try {
      const first = createDesktopSqlDriver(dbPath);
      await first.execute(`create table kv (k text primary key, v text not null) strict`);
      await first.execute(`insert into kv (k, v) values (?, ?)`, ["hello", "world"]);
      await first.close();

      const second = createDesktopSqlDriver(dbPath);
      try {
        expect(await second.query(`select v from kv where k = ?`, ["hello"])).toEqual([{ v: "world" }]);
      } finally {
        await second.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

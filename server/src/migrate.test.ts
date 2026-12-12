import { describe, expect } from "vitest";
import { migrate, type Migration } from "./migrate";
import { test } from "./test-postgres";

const first: Migration = { name: "0001_alpha", sql: "create table alpha (id integer primary key)" };
const second: Migration = { name: "0002_beta", sql: "create table beta (id integer primary key)" };

describe("migrate", () => {
  test("applies migrations once in order and is idempotent on re-run", async ({ sql }) => {
    await migrate(sql, [first, second]);
    await migrate(sql, [first, second]);
    const rows = await sql`select position, name from schema_migrations order by position`;
    expect(rows.map((r) => ({ position: r.position, name: r.name }))).toEqual([
      { position: 0, name: "0001_alpha" },
      { position: 1, name: "0002_beta" },
    ]);
  });

  test("serializes concurrent migrations across separate connections", async ({ connect }) => {
    const a = connect();
    const b = connect();
    await Promise.all([migrate(a, [first, second]), migrate(b, [first, second])]);
    const rows = await a`select name from schema_migrations order by position`;
    expect(rows.map((r) => r.name)).toEqual(["0001_alpha", "0002_beta"]);
  });

  test("refuses to start against a database migrated by a newer Server (S11)", async ({ sql }) => {
    await migrate(sql, [first, second]);
    await expect(migrate(sql, [first])).rejects.toThrow(/newer Server/);
  });

  test("rolls back a failing migration cleanly", async ({ sql }) => {
    const broken: Migration = {
      name: "0002_broken",
      sql: "create table partial (id integer); select * from nonexistent_table;",
    };
    await expect(migrate(sql, [first, broken])).rejects.toThrow(/0002_broken/);
    const rows = await sql`select to_regclass('public.alpha') as alpha, to_regclass('public.partial') as partial`;
    expect(rows[0]).toEqual({ alpha: null, partial: null });
  });
});

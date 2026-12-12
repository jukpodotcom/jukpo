// Advisory-locked forward-only Postgres schema migrator that refuses to run against a newer schema (S11).
import type { ISql, Sql } from "postgres";

export type Migration = { name: string; sql: string };

export async function migrate(sql: Sql, migrations: readonly Migration[]): Promise<void> {
  await sql.begin("isolation level read committed", (tx) => migrateIn(tx, migrations));
}

export async function migrateIn(tx: ISql, migrations: readonly Migration[]): Promise<void> {
  await tx`set local client_min_messages = warning`;
  await tx`select pg_advisory_xact_lock(hashtext('jukpo schema_migrations'))`;
  await tx`create table if not exists schema_migrations (position integer primary key, name text not null)`;
  const applied = await tx`select name from schema_migrations order by position`;
  if (applied.some((row, position) => row.name !== migrations[position]?.name)) {
    throw new Error("The database was migrated by a newer Server, so this Server cannot use it. Update the Server.");
  }
  for (const [position, migration] of migrations.entries()) {
    if (position < applied.length) continue;
    await tx.unsafe(migration.sql).catch((error: unknown) => {
      throw new Error(`Migration ${migration.name} failed`, { cause: error });
    });
    await tx`insert into schema_migrations (position, name) values (${position}, ${migration.name})`;
  }
}

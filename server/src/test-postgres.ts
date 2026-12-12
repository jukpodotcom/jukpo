// Vitest fixture providing one throwaway Postgres cluster per file and one fresh empty database per test.
import postgres, { type Sql } from "postgres";
import { test as base } from "vitest";
import { startPostgres } from "./throwaway-postgres";

export const test = base
  // eslint-disable-next-line no-empty-pattern
  .extend("cluster", { scope: "file" }, async ({}, { onCleanup }) => {
    const cluster = await startPostgres();
    onCleanup(() => cluster.stop());
    return cluster;
  })
  .extend("connect", async ({ cluster }, { onCleanup }) => {
    const database = await cluster.newDatabase();
    const clients: Sql[] = [];
    onCleanup(async () => void (await Promise.all(clients.map((client) => client.end()))));
    return () => {
      const { port, user: username, password } = cluster;
      const client = postgres({ host: "127.0.0.1", port, username, password, database });
      clients.push(client);
      return client;
    };
  })
  .extend("sql", ({ connect }) => connect());

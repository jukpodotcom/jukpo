// Ephemeral Postgres 18 cluster in a temporary directory for Server integration tests.
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

export type ThrowawayPostgres = {
  port: number;
  user: string;
  password: string;
  newDatabase: () => Promise<string>;
  stop: () => Promise<void>;
};

const user = "postgres";
const password = "password";

export async function startPostgres(): Promise<ThrowawayPostgres> {
  const port = await freePort();
  const databaseDir = await mkdtemp(path.join(tmpdir(), "jukpo-postgres-"));
  const cluster = new EmbeddedPostgres({
    databaseDir,
    port,
    user,
    password,
    persistent: false,
    autoRehydrateSymlinks: true,
    onLog: () => {},
  });
  try {
    await cluster.initialise();
    await cluster.start();
  } catch (error) {
    await rm(databaseDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  let databases = 0;
  return {
    port,
    user,
    password,
    newDatabase: async () => {
      const database = `test_${++databases}`;
      await cluster.createDatabase(database);
      return database;
    },
    stop: () => cluster.stop(),
  };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(address)));
    });
  });
}

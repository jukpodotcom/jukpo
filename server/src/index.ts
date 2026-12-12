// Server entrypoint: parses CLI arguments before touching Postgres, runs migrations, and serves HTTP with clean drain.
import { createServer } from "node:http";
import { getRequestListener } from "@hono/node-server";
import postgres from "postgres";
import { createApi } from "./api";
import { parseCli } from "./cli";
import { createLogger } from "./log";
import { migrate } from "./migrate";
import { migrations } from "./migrations";
import { parseTrustedProxies } from "./wire";

async function main(): Promise<void> {
  const command = parseCli(process.argv.slice(2));
  if (command.kind === "invalid") {
    process.stderr.write(`${command.message}\n`);
    process.exitCode = 1;
    return;
  }

  const port = parsePort(process.env.PORT);
  const host = process.env.HOST?.trim() || "127.0.0.1";
  const trustedProxies = parseTrustedProxies(process.env.TRUSTED_PROXIES);
  const log = createLogger();

  const sql = postgres();
  await migrate(sql, migrations);

  const api = createApi({ sql, trustedProxies, log });
  const server = createServer(getRequestListener(api.fetch));

  const shutdown = (signal: string) => {
    log.info("server_stopping", { signal });
    server.keepAliveTimeout = 1;
    server.close(async () => {
      await sql.end({ timeout: 5 });
      log.info("server_stopped");
    });
  };

  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));

  server.listen(port, host, () => {
    log.info("server_listening", { host, port });
  });
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw === "") return 3000;
  if (!/^\d+$/.test(raw)) throw new RangeError(`Invalid PORT: ${raw}`);
  const port = Number(raw);
  if (port < 1 || port > 65535) throw new RangeError(`Invalid PORT: ${raw}`);
  return port;
}

await main();

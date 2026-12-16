// Server entrypoint: parses CLI arguments before touching Postgres, runs migrations, and serves HTTP with clean drain.
import { createServer } from "node:http";
import { getRequestListener } from "@hono/node-server";
import postgres from "postgres";
import { createApi } from "./api";
import { createDiskAttachmentVolume } from "./attachment-volume";
import { parseCli } from "./cli";
import { makeAdminInvite } from "./invites";
import { createLogger } from "./log";
import { migrate } from "./migrate";
import { migrations } from "./migrations";
import { setupCode } from "./server-state";
import { fillMembershipHeads } from "./space-members";
import { startSweeper } from "./sweeper";
import { parseTrustedProxies } from "./wire";

async function main(): Promise<void> {
  const command = parseCli(process.argv.slice(2));
  if (command.kind === "invalid") {
    process.stderr.write(`${command.message}\n`);
    process.exitCode = 1;
    return;
  }

  if (command.kind === "admin-invite") {
    const sql = postgres();
    try {
      await migrate(sql, migrations);
      const result = await makeAdminInvite(sql, command.origin, new Date());
      if ("refusal" in result) {
        process.stderr.write(`${result.refusal}\n`);
        process.exitCode = 1;
      } else {
        process.stdout.write(`${result.link}\n`);
      }
    } finally {
      await sql.end({ timeout: 5 }).catch(() => {});
    }
    return;
  }

  const port = parsePort(process.env.PORT);
  const host = process.env.HOST?.trim() || "127.0.0.1";
  const trustedProxies = parseTrustedProxies(process.env.TRUSTED_PROXIES);
  const log = createLogger();
  const attachments = createDiskAttachmentVolume(process.env.ATTACHMENTS_DIR?.trim() || "data/attachments");

  const sql = postgres();
  try {
    await migrate(sql, migrations);
    await fillMembershipHeads(sql);
    const code = await setupCode(sql);
    if (code !== undefined) log.info("setup_code", { setupCode: code });
  } catch (error) {
    await sql.end({ timeout: 5 }).catch(() => {});
    throw error;
  }

  const stoppingController = new AbortController();
  const stopSweeper = startSweeper(sql, log, attachments);
  const api = createApi({ sql, trustedProxies, log, stopping: stoppingController.signal, attachments });
  const server = createServer(getRequestListener(api.fetch));
  // Node's 5-minute default cuts off a 50 MB upload below ~170 KB/s; 30 minutes bounds one request while the volume's
  // idle timeout ends uploads that stall.
  server.requestTimeout = 30 * 60 * 1000;

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    stoppingController.abort();
    stopSweeper();
    log.info("server_stopping", { signal });
    server.keepAliveTimeout = 1;
    server.keepAliveTimeoutBuffer = 0;
    server.closeIdleConnections();
    const forceClose = setTimeout(() => server.closeAllConnections(), 5_000);
    forceClose.unref();
    server.close((closeError) => {
      clearTimeout(forceClose);
      if (closeError) {
        log.error("server_close_error", { error: closeError.message });
        process.exitCode = 1;
      }
      sql
        .end({ timeout: 5 })
        .then(() => log.info("server_stopped"))
        .catch((endError: unknown) => {
          log.error("database_close_error", {
            error: endError instanceof Error ? endError.message : String(endError),
          });
          process.exitCode = 1;
        });
    });
  };

  server.once("error", (error) => {
    stopping = true;
    stopSweeper();
    log.error("server_listen_error", { error: error.message });
    void sql
      .end({ timeout: 5 })
      .catch(() => {})
      .finally(() => {
        process.exitCode = 1;
      });
  });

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

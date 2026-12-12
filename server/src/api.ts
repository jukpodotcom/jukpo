// Hono HTTP app: CORS, protocol negotiation, body limits, health check, structured logging, and Slice 1 routes.
import { PROTOCOL_HEADER, PROTOCOL_VERSION } from "@jukpo/core";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import type { Sql } from "postgres";
import { accountRoutes } from "./accounts";
import { inviteRoutes } from "./invites";
import { silentLogger, type Logger } from "./log";
import { setupRoutes } from "./setup";
import { Refused, refuse } from "./wire";

export type ApiOptions = {
  sql: Sql;
  now?: () => Date;
  trustedProxies?: ReadonlySet<string>;
  log?: Logger;
  healthTimeoutMs?: number;
};

const defaultBodyLimit = 64 * 1024;
const defaultHealthTimeoutMs = 2_000;
const emptyProxies: ReadonlySet<string> = new Set();

export function createApi({
  sql,
  now = () => new Date(),
  trustedProxies = emptyProxies,
  log = silentLogger,
  healthTimeoutMs = defaultHealthTimeoutMs,
}: ApiOptions): Hono {
  const app = new Hono();

  app.use("*", async (c, next) => {
    const started = performance.now();
    c.header(PROTOCOL_HEADER, String(PROTOCOL_VERSION));
    await next();
    log.info("http_request", {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Math.round(performance.now() - started),
    });
  });

  app.onError((error, c) => {
    if (error instanceof Refused) return refuse(c, error.code, error.retryAfter);
    log.error("http_error", {
      method: c.req.method,
      path: c.req.path,
      error: error instanceof Error ? error.message : String(error),
    });
    return c.json({ error: "internal", message: "Internal server error." }, 500);
  });

  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowHeaders: [PROTOCOL_HEADER, "Content-Type", "Authorization"],
      exposeHeaders: [PROTOCOL_HEADER],
      maxAge: 86_400,
    }),
  );

  app.get("/health", async (c) => {
    const ok = await checkDatabase(sql, healthTimeoutMs);
    return c.json({ ok }, ok ? 200 : 503);
  });

  app.use("*", async (c, next) => {
    const raw = c.req.header(PROTOCOL_HEADER);
    if (!raw || !/^\d+$/.test(raw)) return refuse(c, "protocol-missing");
    const version = Number(raw);
    if (version < PROTOCOL_VERSION) return refuse(c, "app-too-old");
    if (version > PROTOCOL_VERSION) return refuse(c, "server-too-old");
    await next();
  });

  app.use(
    "*",
    bodyLimit({
      maxSize: defaultBodyLimit,
      onError: (c) => refuse(c, "bad-request"),
    }),
  );

  app.route("/", setupRoutes(sql, now, trustedProxies));
  app.route("/", accountRoutes(sql, now, trustedProxies));
  app.route("/", inviteRoutes(sql, now, trustedProxies));

  app.notFound((c) => c.json({ error: "not-found", message: "Not found." }, 404));

  return app;
}

async function checkDatabase(sql: Sql, timeoutMs: number): Promise<boolean> {
  const query = sql`select 1`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      void query.cancel().catch(() => {});
      reject(new Error("Database health check timed out"));
    }, timeoutMs);
  });
  try {
    await Promise.race([query, timeout]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// HTTP application boundary: CORS, protocol negotiation, request framing, health check, and domain route composition.
import { PROTOCOL_HEADER, PROTOCOL_VERSION } from "@jukpo/core";
import { ATTACHMENT_HEADERS } from "@jukpo/core/attachment";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { except } from "hono/combine";
import { cors } from "hono/cors";
import postgres, { type Sql } from "postgres";
import { accountRoutes } from "./accounts";
import type { AttachmentVolume } from "./attachment-volume";
import { attachmentRoutes } from "./attachments";
import { eventRoutes } from "./events";
import { inviteRoutes } from "./invites";
import { silentLogger, type Logger } from "./log";
import { peopleRoutes } from "./people";
import { setupRoutes } from "./setup";
import { membershipRoutes } from "./space-members";
import { spaceRoutes } from "./spaces";
import { refuse, refuseInternal, refuseNotFound } from "./wire";

export type ApiOptions = {
  sql: Sql;
  now?: () => Date;
  trustedProxies?: ReadonlySet<string>;
  log?: Logger;
  healthTimeoutMs?: number;
  stopping?: AbortSignal;
  attachments: AttachmentVolume;
};

const defaultBodyLimit = 64 * 1024;
const largeBodyLimit = 16 * 1024 * 1024;
// A key-rotating membership entry carries one key wrap per Member, so a large Space's passes the default limit.
const largeBodyPaths = ["/spaces/:id/records", "/spaces/:id/erase", "/spaces/:id/membership", "/personal"];
// Attachment uploads stream to disk and enforce ATTACHMENT_MAX_BYTES themselves.
const streamedBodyPaths = ["/spaces/:id/attachments/:attachment"];
const attachmentHeaders = Object.values(ATTACHMENT_HEADERS);
const defaultHealthTimeoutMs = 2_000;
const emptyProxies: ReadonlySet<string> = new Set();

export function createApi({
  sql,
  now = () => new Date(),
  trustedProxies = emptyProxies,
  log = silentLogger,
  healthTimeoutMs = defaultHealthTimeoutMs,
  stopping = new AbortController().signal,
  attachments,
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
    // Postgres text cannot hold NUL, so a name or path that carries one is a bad request, whichever route reads it.
    if (error instanceof postgres.PostgresError && error.code === "22021") return refuse(c, "bad-request");
    log.error("http_error", {
      method: c.req.method,
      path: c.req.path,
      error: error instanceof Error ? error.message : String(error),
    });
    return refuseInternal(c);
  });

  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowHeaders: [PROTOCOL_HEADER, "Content-Type", "Authorization", ...attachmentHeaders],
      exposeHeaders: [PROTOCOL_HEADER, "Content-Length", ...attachmentHeaders],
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

  const limit = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => refuse(c, "bad-request") });
  app.use("*", except([...largeBodyPaths, ...streamedBodyPaths], limit(defaultBodyLimit)));
  for (const path of largeBodyPaths) app.use(path, limit(largeBodyLimit));

  app.route("/", setupRoutes(sql, now, trustedProxies));
  app.route("/", accountRoutes(sql, now, trustedProxies));
  app.route("/", inviteRoutes(sql, now, trustedProxies));
  app.route("/", spaceRoutes(sql, attachments, now));
  app.route("/", membershipRoutes(sql, now));
  app.route("/", peopleRoutes(sql, now));
  app.route("/", eventRoutes(sql, now, stopping, log));
  app.route("/", attachmentRoutes(sql, attachments, now));

  app.notFound((c) => refuseNotFound(c));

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

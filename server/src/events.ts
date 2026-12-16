// Real-time GET /events NDJSON stream backed by transactional Postgres LISTEN/NOTIFY (N18, U20).
// Hides the channel schema, per-user/per-session subscriber indexing, isolated error recovery, heartbeats, and drain.
import { hasExactKeys, isUuid, type SpaceEvent } from "@jukpo/core";
import { Hono } from "hono";
import { stream } from "hono/streaming";
import type { ISql, Sql } from "postgres";
import { sessionOf } from "./accounts";
import { silentLogger, type Logger } from "./log";
import { refuse } from "./wire";

const channel = "space_moved";
const heartbeatMs = 25_000;
const maxInFlightWrites = 64;
const maxStreamsPerSession = 8;

type Notification =
  | { type: "space"; space: string }
  | { type: "members"; space: string; users: string[] }
  | { type: "end-session"; session: string }
  | { type: "end-user"; user: string };

type Device = {
  user: string;
  session: string;
  send: (event: SpaceEvent) => void;
  end: () => void;
};

// Under Postgres's 8000-byte notification cap, with room for the Space ID and JSON framing.
const usersPerNotification = 100;

/** Notifies connected Members of `space` once `tx` commits (N18). */
export async function announceSpace(tx: ISql, space: string): Promise<void> {
  const payload: Notification = { type: "space", space };
  await tx`select pg_notify(${channel}, ${JSON.stringify(payload)})`;
}

/**
 * Tells connected Members of `space`, and `users` who may no longer be Members, that its membership changed once `tx`
 * commits (N18, D6).
 */
export async function announceMembers(tx: ISql, space: string, users: readonly string[]): Promise<void> {
  const named = [...new Set(users)];
  let start = 0;
  do {
    const payload: Notification = { type: "members", space, users: named.slice(start, start + usersPerNotification) };
    await tx`select pg_notify(${channel}, ${JSON.stringify(payload)})`;
    start += usersPerNotification;
  } while (start < named.length);
}

/** Closes every open GET /events stream of `user`'s Devices once `tx` commits, as when an Admin disables them (A16). */
export async function endUserEvents(tx: ISql, user: string): Promise<void> {
  const payload: Notification = { type: "end-user", user };
  await tx`select pg_notify(${channel}, ${JSON.stringify(payload)})`;
}

/** Closes every open GET /events stream for `session` once `tx` commits (U20). */
export async function endSessionEvents(tx: ISql, session: string): Promise<void> {
  const payload: Notification = { type: "end-session", session };
  await tx`select pg_notify(${channel}, ${JSON.stringify(payload)})`;
}

export function eventRoutes(sql: Sql, now: () => Date, stopping: AbortSignal, log: Logger = silentLogger): Hono {
  const routes = new Hono();
  const devices = new Set<Device>();
  const devicesByUser = new Map<string, Set<Device>>();
  const devicesBySession = new Map<string, Set<Device>>();

  let listening: Promise<void> | undefined;
  let listener: { unlisten: () => Promise<void> } | undefined;
  let listenedBefore = false;
  let delivered = Promise.resolve();

  const register = (device: Device) => {
    const existing = devicesBySession.get(device.session);
    if (existing && existing.size >= maxStreamsPerSession) {
      const oldest = existing.values().next().value;
      oldest?.end();
    }
    devices.add(device);
    addIndexed(devicesByUser, device.user, device);
    addIndexed(devicesBySession, device.session, device);
  };

  const unregister = (device: Device) => {
    devices.delete(device);
    removeIndexed(devicesByUser, device.user, device);
    removeIndexed(devicesBySession, device.session, device);
  };

  const endAll = () => {
    for (const device of [...devices]) device.end();
  };

  stopping.addEventListener(
    "abort",
    () => {
      endAll();
      void listener?.unlisten().catch(() => {});
      listener = undefined;
      listening = undefined;
    },
    { once: true },
  );

  async function deliver(raw: string): Promise<void> {
    if (devices.size === 0) return;
    const notice = parseNotification(raw);
    if (!notice) return;

    if (notice.type === "end-session" || notice.type === "end-user") {
      const targets =
        notice.type === "end-session" ? devicesBySession.get(notice.session) : devicesByUser.get(notice.user);
      for (const device of [...(targets ?? [])]) device.end();
      return;
    }

    const connectedUsers = [...devicesByUser.keys()];
    if (connectedUsers.length === 0) return;

    const named = notice.type === "members" ? notice.users : [];
    const recipients = await sql<{ user_id: string; latest: string }[]>`
      select u.id as user_id, s.latest
      from spaces s
      join users u on u.id = any(${named}::uuid[])
        or u.id in (select m.user_id from members m where m.space_id = s.id)
      where s.id = ${notice.space}
        and u.id = any(${connectedUsers}::uuid[])
        and not u.disabled
        and u.deleted_at is null`;

    for (const row of recipients) {
      const latest = Number(row.latest);
      const event: SpaceEvent =
        notice.type === "members" ? { space: notice.space, latest, members: true } : { space: notice.space, latest };
      const targets = devicesByUser.get(row.user_id);
      if (targets) {
        for (const device of [...targets]) device.send(event);
      }
    }
  }

  const ensureListening = (): Promise<void> => {
    listening ??= sql
      .listen(
        channel,
        (payload) => {
          delivered = delivered
            .then(() => deliver(payload))
            .catch((error: unknown) => {
              // Isolate transient DB errors: log and keep healthy streams open instead of dropping everyone.
              log.error("event_delivery_error", {
                error: error instanceof Error ? error.message : String(error),
              });
            });
        },
        () => {
          // A reconnect on the LISTEN connection may have missed notifications, so end streams to prompt resync.
          if (listenedBefore) endAll();
          listenedBefore = true;
        },
      )
      .then((handle) => {
        if (stopping.aborted) {
          void handle.unlisten().catch(() => {});
          return;
        }
        listener = handle;
      })
      .catch((error: unknown) => {
        listening = undefined;
        throw error;
      });
    return listening;
  };

  routes.get("/events", async (c) => {
    const requestSignal = c.req.raw.signal;
    const session = await sessionOf(sql, c, now());
    if (session.state !== "signed-in") return refuse(c, session.state);
    if (stopping.aborted || requestSignal.aborted) {
      c.header("content-type", "application/x-ndjson");
      c.header("cache-control", "no-cache");
      return c.body("", 200);
    }

    await ensureListening();
    c.header("content-type", "application/x-ndjson");
    c.header("cache-control", "no-cache");
    const { id: userId, session: sessionId } = session.user;

    return stream(
      c,
      (out) =>
        new Promise<void>((resolve) => {
          if (stopping.aborted || requestSignal.aborted) {
            resolve();
            return;
          }
          let closed = false;
          let verified = false;
          let inFlight = 0;
          const queued: SpaceEvent[] = [];

          const end = () => {
            if (closed) return;
            closed = true;
            queued.length = 0;
            clearInterval(heartbeat);
            requestSignal.removeEventListener("abort", end);
            unregister(device);
            resolve();
          };
          const write = (line: string) => {
            if (closed || out.aborted || out.closed) {
              end();
              return;
            }
            if (inFlight >= maxInFlightWrites) {
              end();
              return;
            }
            inFlight++;
            void out.write(line).finally(() => {
              inFlight--;
            });
          };
          const heartbeat = setInterval(() => write("\n"), heartbeatMs);
          const device: Device = {
            user: userId,
            session: sessionId,
            send: (event) => {
              if (closed) return;
              if (!verified) {
                if (queued.length >= maxInFlightWrites) {
                  end();
                  return;
                }
                queued.push(event);
                return;
              }
              write(`${JSON.stringify(event)}\n`);
            },
            end,
          };
          register(device);
          out.onAbort(end);
          requestSignal.addEventListener("abort", end, { once: true });

          // Subscribe-then-verify: catch any POST /logout that committed between initial auth and register().
          void sessionOf(sql, c, now())
            .then((rechecked) => {
              if (closed) return;
              if (rechecked.state !== "signed-in" || rechecked.user.session !== sessionId) {
                end();
                return;
              }
              verified = true;
              for (const event of queued) write(`${JSON.stringify(event)}\n`);
              queued.length = 0;
            })
            .catch(end);
        }),
    );
  });

  return routes;
}

function parseNotification(raw: string): Notification | undefined {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (hasExactKeys(json, ["type", "space"]) && Reflect.get(json, "type") === "space") {
    const space: unknown = Reflect.get(json, "space");
    return isUuid(space) ? { type: "space", space } : undefined;
  }
  if (hasExactKeys(json, ["type", "space", "users"]) && Reflect.get(json, "type") === "members") {
    const space: unknown = Reflect.get(json, "space");
    const users: unknown = Reflect.get(json, "users");
    if (!isUuid(space) || !Array.isArray(users) || !users.every(isUuid)) return undefined;
    return { type: "members", space, users };
  }
  if (hasExactKeys(json, ["type", "session"]) && Reflect.get(json, "type") === "end-session") {
    const session: unknown = Reflect.get(json, "session");
    return typeof session === "string" && session.length > 0 ? { type: "end-session", session } : undefined;
  }
  if (hasExactKeys(json, ["type", "user"]) && Reflect.get(json, "type") === "end-user") {
    const user: unknown = Reflect.get(json, "user");
    return isUuid(user) ? { type: "end-user", user } : undefined;
  }
  return undefined;
}

function addIndexed(map: Map<string, Set<Device>>, key: string, device: Device): void {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(device);
}

function removeIndexed(map: Map<string, Set<Device>>, key: string, device: Device): void {
  const set = map.get(key);
  if (!set) return;
  set.delete(device);
  if (set.size === 0) map.delete(key);
}

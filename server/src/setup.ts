// First-run Server setup routes using a one-time Setup code that names the Server and creates its first Admin (S4 to S8, S12).
import { parseSetupBody, parseSetupCodeBody, type ServerAnswer, type SessionAnswer } from "@jukpo/core";
import { Hono } from "hono";
import type { Sql } from "postgres";
import { addUser, parseNewUser } from "./accounts";
import { claimSetupCode, matchesSetupCode, serverName } from "./server-state";
import { guessFrom } from "./tries";
import { bodyOf, clientAddress, refuse } from "./wire";

export function setupRoutes(sql: Sql, now: () => Date, trustedProxies: ReadonlySet<string>): Hono {
  const routes = new Hono();

  routes.get("/server", async (c) => {
    const name = await serverName(sql);
    const answer: ServerAnswer = name !== undefined ? { state: "ready", name } : { state: "new" };
    return c.json(answer);
  });

  routes.post("/setup/check", async (c) => {
    const body = await bodyOf(c, parseSetupCodeBody);
    if (!body) return refuse(c, "bad-request");
    const address = clientAddress(c, trustedProxies);
    return sql.begin(async (tx) => {
      const guessed = await guessFrom(tx, address, now(), async () =>
        (await matchesSetupCode(tx, body.setupCode)) ? true : undefined,
      );
      if (guessed.kind === "too-many-tries") return refuse(c, "too-many-tries", guessed.seconds);
      return guessed.kind === "right" ? c.body(null, 204) : refuse(c, "wrong-setup-code");
    });
  });

  routes.post("/setup", async (c) => {
    const body = await bodyOf(c, parseSetupBody);
    const admin = body && parseNewUser(body);
    const name = body?.serverName.trim();
    if (!body || !admin || !name) return refuse(c, "bad-request");
    const address = clientAddress(c, trustedProxies);
    return sql.begin(async (tx) => {
      const at = now();
      const guessed = await guessFrom(tx, address, at, async () =>
        (await claimSetupCode(tx, body.setupCode, name)) ? true : undefined,
      );
      if (guessed.kind === "too-many-tries") return refuse(c, "too-many-tries", guessed.seconds);
      if (guessed.kind === "wrong") return refuse(c, "wrong-setup-code");
      const session = await addUser(tx, admin, "admin", at);
      if (session === undefined) throw new Error(`@${admin.username} already exists before setup`);
      const answer: SessionAnswer = { ...session, serverName: name, displayName: admin.displayName, role: "admin" };
      return c.json(answer);
    });
  });

  return routes;
}

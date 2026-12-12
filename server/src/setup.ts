// First-run Server setup using a one-time Setup code that names the Server and creates its first Admin (S4 to S8, S12).
import { randomInt } from "node:crypto";
import { setupCodeFields, setupFields, type ServerAnswer, type SessionAnswer } from "@jukpo/core";
import { Hono } from "hono";
import type { Sql } from "postgres";
import { addUser, parseNewUser } from "./accounts";
import { guessFrom } from "./tries";
import { bodyOf, clientAddress, refuse } from "./wire";

// Unambiguous Crockford-like alphabet omitting 0/O and 1/I/L.
const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** Returns the active Setup code (XXXX-XXXX), generating one on a fresh database, or undefined once set up. */
export async function setupCode(sql: Sql): Promise<string | undefined> {
  const fresh = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)] ?? "2").join("");
  await sql`insert into server (setup_code) values (${fresh}) on conflict do nothing`;
  const [server] = await sql<{ setup_code: string | null }[]>`select setup_code from server`;
  const code = server?.setup_code;
  return code ? `${code.slice(0, 4)}-${code.slice(4)}` : undefined;
}

export function setupRoutes(sql: Sql, now: () => Date, trustedProxies: ReadonlySet<string>): Hono {
  const routes = new Hono();

  routes.get("/server", async (c) => {
    const [server] = await sql<{ name: string | null }[]>`select name from server`;
    const answer: ServerAnswer = server?.name ? { state: "ready", name: server.name } : { state: "new" };
    return c.json(answer);
  });

  routes.post("/setup/check", async (c) => {
    const body = await bodyOf(c, setupCodeFields);
    if (!body) return refuse(c, "bad-request");
    const address = clientAddress(c, trustedProxies);
    return sql.begin(async (tx) => {
      const guessed = await guessFrom(tx, address, now(), async () => {
        const [found] = await tx`select 1 from server where setup_code = ${canonical(body.setupCode)}`;
        return found;
      });
      if (guessed.kind === "too-many-tries") return refuse(c, "too-many-tries", guessed.seconds);
      return guessed.kind === "right" ? c.body(null, 204) : refuse(c, "wrong-setup-code");
    });
  });

  routes.post("/setup", async (c) => {
    const body = await bodyOf(c, setupFields);
    const admin = body && parseNewUser(body);
    const name = body?.serverName.trim();
    if (!body || !admin || !name) return refuse(c, "bad-request");
    const address = clientAddress(c, trustedProxies);
    return sql.begin(async (tx) => {
      const at = now();
      const guessed = await guessFrom(tx, address, at, async () => {
        const [used] = await tx`
          update server set name = ${name}, setup_code = null
          where setup_code = ${canonical(body.setupCode)} returning name`;
        return used;
      });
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

function canonical(code: string): string {
  return code.replace(/[\s-]/g, "").toUpperCase();
}

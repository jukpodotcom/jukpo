// Owns the singleton `server` table: Setup code generation, claiming, and Server name lookups (S4 to S8, S12).
import { randomInt } from "node:crypto";
import type { ISql, Sql } from "postgres";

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

export async function serverName(tx: ISql): Promise<string | undefined> {
  const [server] = await tx<{ name: string | null }[]>`select name from server`;
  return server?.name ?? undefined;
}

export async function requireServerName(tx: ISql): Promise<string> {
  const name = await serverName(tx);
  if (name === undefined) throw new Error("Server is missing its name after setup");
  return name;
}

export async function requireServerInfo(tx: ISql): Promise<{ name: string; history: string }> {
  const [server] = await tx<{ name: string | null; history: string }[]>`select name, history from server`;
  if (!server || server.name === null) throw new Error("Server is missing its name after setup");
  return { name: server.name, history: server.history };
}

export async function matchesSetupCode(tx: ISql, code: string): Promise<boolean> {
  const [found] = await tx`select 1 from server where setup_code = ${canonical(code)}`;
  return found !== undefined;
}

export async function claimSetupCode(tx: ISql, code: string, name: string): Promise<boolean> {
  const [used] = await tx`
    update server set name = ${name}, setup_code = null
    where setup_code = ${canonical(code)} returning name`;
  return used !== undefined;
}

function canonical(code: string): string {
  return code.replace(/[\s-]/g, "").toUpperCase();
}

// Single-use expiring Invites, Admin recovery links, and joining a Server (I1 to I10, S10, U4).
import { randomBytes } from "node:crypto";
import {
  isInviteToken,
  isUsername,
  joinFields,
  type AvailabilityAnswer,
  type CreatedInviteAnswer,
  type InviteAnswer,
  type PersonAnswer,
  type SessionAnswer,
} from "@jukpo/core";
import { Hono, type Context } from "hono";
import type { ISql, Sql } from "postgres";
import { addUser, heldUntil, parseNewUser, sessionOf, type Role } from "./accounts";
import { parseServerOrigin } from "./cli";
import { guessFrom } from "./tries";
import { bodyOf, clientAddress, refuse } from "./wire";

const lifetimeMs = 7 * 24 * 60 * 60 * 1000;

type InviteRow = {
  token: string;
  role: Role;
  closed: "used" | "revoked" | null;
  expires_at: Date;
  maker: (PersonAnswer & { mayInvite: boolean }) | null;
};

/** S10: creates a maker-less 7-day Admin Invite link at `address`, refusing before setup or on non-http(s) URLs. */
export async function makeAdminInvite(
  sql: Sql,
  address: string,
  now: Date,
): Promise<{ link: string } | { refusal: string }> {
  const parsed = parseServerOrigin(address);
  if ("refusal" in parsed) return parsed;
  const [ready] = await sql`select 1 from server where name is not null`;
  if (!ready) {
    return { refusal: "This Server is not set up yet. Set it up in the App with the setup code it prints." };
  }
  const created = await insertInvite(sql, "admin", null, now);
  return { link: `${parsed.origin}/invite/${created.token}` };
}

export function inviteRoutes(sql: Sql, now: () => Date, trustedProxies: ReadonlySet<string>): Hono {
  const routes = new Hono();

  const findInvite = async (tx: ISql, c: Context, token: string, at: Date): Promise<InviteRow | Response> => {
    const address = clientAddress(c, trustedProxies);
    const guessed = await guessFrom(tx, address, at, async () => {
      if (!isInviteToken(token)) return undefined;
      const [invite] = await tx<InviteRow[]>`
        select i.token, i.role, i.closed, i.expires_at,
          case when m.id is not null then json_build_object(
            'username', m.username,
            'displayName', m.display_name,
            'mayInvite', m.role = 'admin' and not m.disabled and m.deleted_at is null
          ) end as maker
        from invites i left join users m on m.id = i.made_by
        where i.token = ${token}
        for update of i`;
      return invite;
    });
    if (guessed.kind === "too-many-tries") return refuse(c, "too-many-tries", guessed.seconds);
    return guessed.kind === "right" ? guessed.found : refuse(c, "unknown-invite");
  };

  routes.post("/invites", (c) =>
    sql.begin(async (tx) => {
      const at = now();
      const session = await sessionOf(tx, c, at);
      if (session.state !== "signed-in") return refuse(c, session.state);
      if (session.user.role !== "admin") return refuse(c, "not-admin");
      const created = await insertInvite(tx, "user", session.user.id, at);
      const answer: CreatedInviteAnswer = { token: created.token, expiresAt: created.expiresAt.toISOString() };
      return c.json(answer);
    }),
  );

  routes.post("/invites/:token/revoke", (c) => {
    const token = c.req.param("token");
    return sql.begin(async (tx) => {
      const at = now();
      const session = await sessionOf(tx, c, at);
      if (session.state !== "signed-in") return refuse(c, session.state);
      if (session.user.role !== "admin") return refuse(c, "not-admin");
      if (!isInviteToken(token)) return refuse(c, "unknown-invite");
      const updated = await tx`
        update invites set closed = coalesce(closed, 'revoked') where token = ${token} returning 1`;
      return updated.length === 0 ? refuse(c, "unknown-invite") : c.body(null, 204);
    });
  });

  routes.get("/invites/:token", (c) =>
    sql.begin(async (tx) => {
      const at = now();
      const invite = await findInvite(tx, c, c.req.param("token"), at);
      if (invite instanceof Response) return invite;
      const [server] = await tx<{ name: string | null }[]>`select name from server`;
      if (!server?.name) throw new Error("Server has an invite without a server name");
      const answer: InviteAnswer = {
        state: stateOf(invite, at),
        serverName: server.name,
        invitedBy: invite.maker ? { username: invite.maker.username, displayName: invite.maker.displayName } : null,
      };
      return c.json(answer);
    }),
  );

  routes.get("/invites/:token/usernames/:username", (c) => {
    const username = c.req.param("username");
    if (!isUsername(username)) return refuse(c, "bad-request");
    return sql.begin(async (tx) => {
      const at = now();
      const invite = await findInvite(tx, c, c.req.param("token"), at);
      if (invite instanceof Response) return invite;
      if (stateOf(invite, at) !== "open") return refuse(c, "closed-invite");
      const [user] = await tx<{ deleted_at: Date | null }[]>`select deleted_at from users where username = ${username}`;
      return c.json(availability(user, at));
    });
  });

  routes.post("/join", async (c) => {
    const body = await bodyOf(c, joinFields);
    const user = body && parseNewUser(body);
    if (!body || !user) return refuse(c, "bad-request");
    return sql.begin(async (tx) => {
      const at = now();
      const invite = await findInvite(tx, c, body.token, at);
      if (invite instanceof Response) return invite;
      if (stateOf(invite, at) !== "open") return refuse(c, "closed-invite");
      const session = await addUser(tx, user, invite.role, at);
      if (session === undefined) return refuse(c, "username-unavailable");
      await tx`update invites set closed = 'used' where token = ${invite.token}`;
      const [server] = await tx<{ name: string | null }[]>`select name from server`;
      if (!server?.name) throw new Error("Server has an invite without a server name");
      const answer: SessionAnswer = {
        ...session,
        serverName: server.name,
        displayName: user.displayName,
        role: invite.role,
      };
      return c.json(answer);
    });
  });

  return routes;
}

async function insertInvite(
  tx: ISql,
  role: Role,
  maker: string | null,
  at: Date,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(16).toString("base64url");
  const expiresAt = new Date(at.getTime() + lifetimeMs);
  await tx`
    insert into invites (token, role, made_by, created_at, expires_at)
    values (${token}, ${role}, ${maker}, ${at}, ${expiresAt})`;
  return { token, expiresAt };
}

function stateOf(invite: InviteRow, at: Date): InviteAnswer["state"] {
  if (invite.closed !== null) return invite.closed;
  if (invite.role === "user" && (invite.maker === null || !invite.maker.mayInvite)) return "revoked";
  return invite.expires_at.getTime() <= at.getTime() ? "expired" : "open";
}

function availability(user: { deleted_at: Date | null } | undefined, at: Date): AvailabilityAnswer {
  if (!user) return { state: "free" };
  if (user.deleted_at === null) return { state: "taken" };
  const until = heldUntil(user.deleted_at);
  return until.getTime() <= at.getTime() ? { state: "free" } : { state: "held", until: until.toISOString() };
}

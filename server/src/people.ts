// The people on a Server as a signed-in User sees them, and every change answered with that view: a User's own Display
// name, the Server's name, and an Admin's changes to other Users (U5, U21, S8, A1 to A16, I8).
import {
  encodeBase64,
  isUsername,
  parseDisplayNameBody,
  parseServerNameBody,
  userChanges,
  type OpenInvite,
  type PeopleAnswer,
  type PersonOnServer,
  type RefusalCode,
  type UserChange,
} from "@jukpo/core";
import { Hono, type Context } from "hono";
import type { Fragment, ISql, Sql } from "postgres";
import { heldUntil, sessionOf, type SignedIn } from "./accounts";
import { endUserEvents } from "./events";
import { restoreHeld, takeOutDeleted } from "./space-members";
import { bodyOf, Refused, refuse } from "./wire";

type UserUpdate = {
  /** Only Undo names a deleted User, and only within the Lease (A11, A14). */
  names: "live" | "deleted";
  apply: (tx: ISql, user: string, at: Date) => Promise<void>;
};

// Deleting keeps the whole record, so Undo brings the same one back (A6).
const userUpdates: Record<UserChange, UserUpdate> = {
  "make-admin": { names: "live", apply: (tx, user) => set(tx, user, tx`role = 'admin'`) },
  "remove-admin": { names: "live", apply: (tx, user) => set(tx, user, tx`role = 'user'`) },
  disable: {
    names: "live",
    apply: async (tx, user) => {
      await set(tx, user, tx`disabled = true`);
      await endUserEvents(tx, user);
    },
  },
  enable: { names: "live", apply: (tx, user) => set(tx, user, tx`disabled = false`) },
  delete: {
    names: "live",
    apply: async (tx, user, at) => {
      await set(tx, user, tx`deleted_at = ${at}`);
      await takeOutDeleted(tx, user, at);
      await endUserEvents(tx, user);
    },
  },
  restore: {
    names: "deleted",
    apply: async (tx, user) => {
      await set(tx, user, tx`deleted_at = null`);
      await restoreHeld(tx, user);
    },
  },
};

async function set(tx: ISql, user: string, columns: Fragment): Promise<void> {
  await tx`update users set ${columns} where id = ${user}`;
}

export function peopleRoutes(sql: Sql, now: () => Date): Hono {
  const routes = new Hono();

  // Admin changes take turns on the server row's lock and read their Admin after taking it, so two Admins demoting each
  // other at once cannot leave the Server with none (A4). A refusal rolls back whatever `change` did.
  const asAdmin = async (
    c: Context,
    change: (tx: ISql, admin: SignedIn, at: Date) => Promise<RefusalCode | undefined>,
  ): Promise<Response> => {
    const answer = await sql
      .begin(async (tx) => {
        await tx`select from server for update`;
        const at = now();
        const session = await sessionOf(tx, c, at);
        if (session.state !== "signed-in") throw new Refused(session.state);
        if (session.user.role !== "admin") throw new Refused("not-admin");
        const refusal = await change(tx, session.user, at);
        if (refusal) throw new Refused(refusal);
        return peopleFor(tx, session.user.id, at);
      })
      .catch((error: unknown) => {
        if (error instanceof Refused) return error;
        throw error;
      });
    return answer instanceof Refused ? refuse(c, answer.code) : c.json(answer);
  };

  routes.get("/people", (c) =>
    sql.begin("isolation level repeatable read, read only", async (tx) => {
      const at = now();
      const session = await sessionOf(tx, c, at);
      if (session.state === "deleted") {
        const answer: PeopleAnswer = { state: "deleted", until: session.until.toISOString() };
        return c.json(answer);
      }
      if (session.state !== "signed-in") return refuse(c, session.state);
      return c.json(await peopleFor(tx, session.user.id, at));
    }),
  );

  routes.post("/me/display-name", async (c) => {
    const body = await bodyOf(c, parseDisplayNameBody);
    if (!body) return refuse(c, "bad-request");
    return sql.begin(async (tx) => {
      const at = now();
      const session = await sessionOf(tx, c, at);
      if (session.state !== "signed-in") return refuse(c, session.state);
      const [updated] = await tx<{ id: string }[]>`
        update users set display_name = ${body.displayName.trim()}
        where id = ${session.user.id} and not disabled and deleted_at is null
        returning id`;
      if (!updated) {
        const current = await sessionOf(tx, c, at);
        return refuse(c, current.state === "signed-in" ? "disabled" : current.state);
      }
      return c.json(await peopleFor(tx, session.user.id, at));
    });
  });

  routes.post("/server/name", async (c) => {
    const name = (await bodyOf(c, parseServerNameBody))?.name.trim();
    if (!name) return refuse(c, "bad-request");
    return asAdmin(c, async (tx) => {
      await tx`update server set name = ${name}`;
      return undefined;
    });
  });

  for (const change of userChanges) {
    routes.post(`/users/:username/${change}`, (c) =>
      asAdmin(c, async (tx, admin, at) => {
        const username = c.req.param("username");
        if (!isUsername(username)) return "unknown-user";
        // `no key update` lets a concurrent leave or removal still check its lost_spaces foreign key against this row.
        const [user] = await tx<{ id: string; deleted_at: Date | null }[]>`
          select id, deleted_at from users where username = ${username} for no key update`;
        if (!user) return "unknown-user";
        if (user.id === admin.id) return "own-user";
        const update = userUpdates[change];
        const leased = user.deleted_at !== null && heldUntil(user.deleted_at, at) !== undefined;
        const live = user.deleted_at === null;
        if (update.names === "live" ? !live : !leased) return "unknown-user";
        await update.apply(tx, user.id, at);
        return undefined;
      }),
    );
  }

  return routes;
}

/**
 * What the Server holds that User `me` may see: Users not deleted, and for an Admin, disabled and deleted Users and
 * open Invites too (U21, A5, A15, I8).
 */
async function peopleFor(tx: ISql, me: string, at: Date): Promise<PeopleAnswer> {
  const [mine] = await tx<{ name: string; role: SignedIn["role"]; disabled: boolean; deleted_at: Date | null }[]>`
    select s.name, u.role, u.disabled, u.deleted_at from server s join users u on u.id = ${me}`;
  if (!mine) throw new Error(`User ${me}'s session outlived their record`);
  const admin = mine.role === "admin" && !mine.disabled && mine.deleted_at === null;
  const users = await tx<
    {
      id: string;
      username: string;
      display_name: string;
      role: SignedIn["role"];
      disabled: boolean;
      signing_key: Uint8Array;
      encryption_key: Uint8Array;
    }[]
  >`
    select id, username, display_name, role, disabled, signing_key, encryption_key
    from users
    where deleted_at is null and (${admin} or not disabled)
    order by created_at, username`;
  const deleted = admin
    ? await tx<{ username: string; display_name: string; deleted_at: Date }[]>`
        select username, display_name, deleted_at from users where deleted_at is not null order by deleted_at, username`
    : [];
  const invites = admin
    ? await tx<{ token: string; expires_at: Date; username: string; display_name: string }[]>`
        select i.token, i.expires_at, m.username, m.display_name
        from invites i join users m on m.id = i.made_by
        where i.role = 'user' and i.closed is null and i.expires_at > ${at}
          and m.role = 'admin' and not m.disabled and m.deleted_at is null
        order by i.created_at, i.token`
    : [];
  const people: PersonOnServer[] = users.map((user) => ({
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    role: user.role,
    disabled: user.disabled,
    signingKey: encodeBase64(user.signing_key),
    encryptionKey: encodeBase64(user.encryption_key),
  }));
  return {
    state: "user",
    serverName: mine.name,
    users: people,
    deleted: deleted.flatMap((user) => {
      const until = heldUntil(user.deleted_at, at);
      return until ? [{ username: user.username, displayName: user.display_name, until: until.toISOString() }] : [];
    }),
    invites: invites.map((invite): OpenInvite => ({
      token: invite.token,
      expiresAt: invite.expires_at.toISOString(),
      createdBy: { username: invite.username, displayName: invite.display_name },
    })),
  };
}

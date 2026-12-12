// User accounts, session resolution, and zero-knowledge password and recovery endpoints (E3 to E5, U1 to U23).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  encodeBase64,
  isUsername,
  loginFields,
  parseEncryptionKey,
  parseSalt,
  parseSigningKey,
  passwordFields,
  recoveryFields,
  recoveryKeyFields,
  resetFields,
  unlockFields,
  type LoginAnswer,
  type NewUserBody,
  type RecoveryAnswer,
  type RefusalCode,
  type SaltAnswer,
  type SessionAnswer,
  type SigningPublicKey,
  type UnlockAnswer,
} from "@jukpo/core";
import { Hono, type Context } from "hono";
import type { ISql, Sql } from "postgres";
import { guessFrom, perUsername, secondsToWait } from "./tries";
import { bodyOf, bytesOf, clientAddress, refuse } from "./wire";

export type Role = SessionAnswer["role"];

export type SignedIn = {
  id: string;
  username: string;
  role: Role;
  signingKey: SigningPublicKey;
  session: string;
};

export type Session =
  | { state: "logged-out" | "disabled" }
  | { state: "deleted"; id: string; until: Date }
  | { state: "signed-in"; user: SignedIn };

export type NewUser = {
  username: string;
  displayName: string;
  salt: Uint8Array;
  proof: Uint8Array;
  wrappedKeys: Uint8Array;
  recoveryProof: Uint8Array;
  recoveryWrappedKeys: Uint8Array;
  encryptionKey: Uint8Array;
  signingKey: Uint8Array;
};

type UserRow = {
  id: string;
  display_name: string;
  role: Role;
  disabled: boolean;
  proof_hash: Uint8Array;
  wrapped_keys: Uint8Array;
  recovery_proof_hash: Uint8Array;
  recovery_wrapped_keys: Uint8Array;
};

type Tried =
  | { kind: "unknown-user" }
  | { kind: "too-many-tries"; seconds: number }
  | { kind: "wrong" }
  | { kind: "disabled" }
  | { kind: "right"; user: UserRow };

const leaseMs = 7 * 24 * 60 * 60 * 1000;
const proofLength = 32;

export function parseNewUser(body: NewUserBody): NewUser | undefined {
  if (!isUsername(body.username)) return undefined;
  const saltBytes = bytesOf(body.salt);
  const salt = saltBytes && parseSalt(saltBytes);
  const proof = bytesOf(body.proof);
  const wrappedKeys = bytesOf(body.wrappedKeys);
  const recoveryProof = bytesOf(body.recoveryProof);
  const recoveryWrappedKeys = bytesOf(body.recoveryWrappedKeys);
  const encBytes = bytesOf(body.encryptionKey);
  const encryptionKey = encBytes && parseEncryptionKey(encBytes);
  const signBytes = bytesOf(body.signingKey);
  const signingKey = signBytes && parseSigningKey(signBytes);
  if (!salt || !proof || proof.length !== proofLength || !wrappedKeys) return undefined;
  if (!recoveryProof || recoveryProof.length !== proofLength || !recoveryWrappedKeys) return undefined;
  if (!encryptionKey || !signingKey) return undefined;
  return {
    username: body.username,
    displayName: body.displayName.trim(),
    salt,
    proof,
    wrappedKeys,
    recoveryProof,
    recoveryWrappedKeys,
    encryptionKey,
    signingKey,
  };
}

export async function addUser(
  tx: ISql,
  user: NewUser,
  role: Role,
  at: Date,
): Promise<{ token: string; userId: string } | undefined> {
  const [added] = await tx<{ id: string }[]>`
    insert into users (
      username, display_name, role, salt, proof_hash, wrapped_keys, recovery_proof_hash, recovery_wrapped_keys,
      recovery_key_made_at, encryption_key, signing_key, created_at
    ) values (
      ${user.username}, ${user.displayName}, ${role}, ${user.salt}, ${hash(user.proof)}, ${user.wrappedKeys},
      ${hash(user.recoveryProof)}, ${user.recoveryWrappedKeys}, ${at}, ${user.encryptionKey}, ${user.signingKey}, ${at}
    ) on conflict (username) do nothing returning id`;
  if (!added) return undefined;
  return { token: await openSession(tx, added.id, at), userId: added.id };
}

export function heldUntil(deletedAt: Date): Date {
  return new Date(deletedAt.getTime() + leaseMs);
}

export async function sessionOf(tx: ISql, c: Context, now: Date): Promise<Session> {
  const token = bearerOf(c);
  if (token === undefined) return { state: "logged-out" };
  const tokenHash = hash(token);
  const [row] = await tx<
    {
      id: string;
      username: string;
      role: Role;
      signing_key: Uint8Array;
      disabled: boolean;
      deleted_at: Date | null;
    }[]
  >`
    select u.id, u.username, u.role, u.signing_key, u.disabled, u.deleted_at
    from sessions s join users u on u.id = s.user_id
    where s.token_hash = ${tokenHash}`;
  if (!row) return { state: "logged-out" };
  if (row.deleted_at !== null) {
    const until = heldUntil(row.deleted_at);
    return until.getTime() <= now.getTime() ? { state: "logged-out" } : { state: "deleted", id: row.id, until };
  }
  if (row.disabled) return { state: "disabled" };
  const signingKey = parseSigningKey(row.signing_key);
  if (signingKey === undefined) return { state: "logged-out" };
  return {
    state: "signed-in",
    user: { id: row.id, username: row.username, role: row.role, signingKey, session: encodeBase64(tokenHash) },
  };
}

export function accountRoutes(sql: Sql, now: () => Date, trustedProxies: ReadonlySet<string>): Hono {
  const routes = new Hono();

  const withPassword = (c: Context, proof: Uint8Array, answer: (tx: ISql, user: UserRow) => Promise<Response>) =>
    sql.begin(async (tx) => {
      const session = await sessionOf(tx, c, now());
      if (session.state !== "signed-in") return refuse(c, session.state);
      const tried = await tryProof(tx, session.user.username, "password", proof, now());
      return tried.kind === "right" ? answer(tx, tried.user) : refused(c, tried, "wrong-password");
    });

  routes.get("/users/:username/salt", async (c) => {
    const username = c.req.param("username") ?? "";
    const address = clientAddress(c, trustedProxies);
    return sql.begin(async (tx) => {
      const guessed = await guessFrom(tx, address, now(), async () => {
        const [user] = await tx<{ salt: Uint8Array }[]>`
          select salt from users where username = ${username} and deleted_at is null`;
        return user;
      });
      if (guessed.kind === "too-many-tries") return refuse(c, "too-many-tries", guessed.seconds);
      if (guessed.kind === "wrong") return refuse(c, "unknown-user");
      const answer: SaltAnswer = { salt: encodeBase64(guessed.found.salt) };
      return c.json(answer);
    });
  });

  routes.post("/login", async (c) => {
    const body = await bodyOf(c, loginFields);
    const proof = body && bytesOf(body.proof);
    if (!body || !proof) return refuse(c, "bad-request");
    return sql.begin(async (tx) => {
      const tried = await tryProof(tx, body.username, "password", proof, now());
      if (tried.kind !== "right") return refused(c, tried, "wrong-password");
      const session = await sessionFor(tx, tried.user, now());
      const answer: LoginAnswer = { ...session, wrappedKeys: encodeBase64(tried.user.wrapped_keys) };
      return c.json(answer);
    });
  });

  routes.post("/logout", async (c) => {
    const token = bearerOf(c);
    if (token !== undefined) {
      await sql`delete from sessions where token_hash = ${hash(token)}`;
    }
    return c.body(null, 204);
  });

  routes.post("/recovery", async (c) => {
    const body = await bodyOf(c, recoveryFields);
    const recoveryProof = body && bytesOf(body.recoveryProof);
    if (!body || !recoveryProof) return refuse(c, "bad-request");
    return sql.begin(async (tx) => {
      const tried = await tryProof(tx, body.username, "recovery key", recoveryProof, now());
      if (tried.kind !== "right") return refused(c, tried, "wrong-key");
      const answer: RecoveryAnswer = { recoveryWrappedKeys: encodeBase64(tried.user.recovery_wrapped_keys) };
      return c.json(answer);
    });
  });

  routes.post("/reset", async (c) => {
    const body = await bodyOf(c, resetFields);
    const recoveryProof = body && bytesOf(body.recoveryProof);
    const proof = body && bytesOf(body.proof);
    const wrappedKeys = body && bytesOf(body.wrappedKeys);
    if (!body || !recoveryProof || !proof || proof.length !== proofLength || !wrappedKeys) {
      return refuse(c, "bad-request");
    }
    return sql.begin(async (tx) => {
      const tried = await tryProof(tx, body.username, "recovery key", recoveryProof, now());
      if (tried.kind !== "right") return refused(c, tried, "wrong-key");
      await tx`update users set proof_hash = ${hash(proof)}, wrapped_keys = ${wrappedKeys} where id = ${tried.user.id}`;
      const answer: SessionAnswer = await sessionFor(tx, tried.user, now());
      return c.json(answer);
    });
  });

  routes.post("/me/unlock", async (c) => {
    const body = await bodyOf(c, unlockFields);
    const proof = body && bytesOf(body.proof);
    if (!proof) return refuse(c, "bad-request");
    return withPassword(c, proof, async (_, user) => {
      const answer: UnlockAnswer = { wrappedKeys: encodeBase64(user.wrapped_keys) };
      return c.json(answer);
    });
  });

  routes.post("/me/password", async (c) => {
    const body = await bodyOf(c, passwordFields);
    const proof = body && bytesOf(body.proof);
    const newProof = body && bytesOf(body.newProof);
    const wrappedKeys = body && bytesOf(body.wrappedKeys);
    if (!proof || !newProof || newProof.length !== proofLength || !wrappedKeys) return refuse(c, "bad-request");
    return withPassword(c, proof, async (tx, user) => {
      await tx`update users set proof_hash = ${hash(newProof)}, wrapped_keys = ${wrappedKeys} where id = ${user.id}`;
      return c.body(null, 204);
    });
  });

  routes.post("/me/recovery-key", async (c) => {
    const body = await bodyOf(c, recoveryKeyFields);
    const proof = body && bytesOf(body.proof);
    const recoveryProof = body && bytesOf(body.recoveryProof);
    const recoveryWrappedKeys = body && bytesOf(body.recoveryWrappedKeys);
    if (!proof || !recoveryProof || recoveryProof.length !== proofLength || !recoveryWrappedKeys) {
      return refuse(c, "bad-request");
    }
    return withPassword(c, proof, async (tx, user) => {
      await tx`
        update users
        set recovery_proof_hash = ${hash(recoveryProof)},
            recovery_wrapped_keys = ${recoveryWrappedKeys},
            recovery_key_made_at = ${now()}
        where id = ${user.id}`;
      return c.body(null, 204);
    });
  });

  return routes;
}

async function tryProof(
  tx: ISql,
  username: string,
  secret: "password" | "recovery key",
  proof: Uint8Array,
  now: Date,
): Promise<Tried> {
  const [user] = await tx<UserRow[]>`
    select id, display_name, role, disabled, proof_hash, wrapped_keys, recovery_proof_hash, recovery_wrapped_keys
    from users where username = ${username} and deleted_at is null for update`;
  if (!user) return { kind: "unknown-user" };
  const windowStart = new Date(now.getTime() - perUsername.windowMs);
  await tx`delete from failed_tries where user_id = ${user.id} and at <= ${windowStart}`;
  const tries = await tx<{ at: Date }[]>`select at from failed_tries where user_id = ${user.id} order by at`;
  const seconds = secondsToWait(
    tries.map((wrong) => wrong.at),
    now,
    perUsername,
  );
  if (seconds > 0) return { kind: "too-many-tries", seconds };
  const expected = secret === "password" ? user.proof_hash : user.recovery_proof_hash;
  if (!timingSafeEqual(hash(proof), expected)) {
    await tx`insert into failed_tries (user_id, at) values (${user.id}, ${now})`;
    return { kind: "wrong" };
  }
  await tx`delete from failed_tries where user_id = ${user.id}`;
  return user.disabled ? { kind: "disabled" } : { kind: "right", user };
}

function refused(c: Context, tried: Exclude<Tried, { kind: "right" }>, wrong: RefusalCode): Response {
  if (tried.kind === "too-many-tries") return refuse(c, "too-many-tries", tried.seconds);
  return refuse(c, tried.kind === "wrong" ? wrong : tried.kind);
}

async function sessionFor(tx: ISql, user: UserRow, at: Date): Promise<SessionAnswer> {
  const token = await openSession(tx, user.id, at);
  const [server] = await tx<{ name: string | null }[]>`select name from server`;
  return { token, userId: user.id, serverName: server?.name ?? "", displayName: user.display_name, role: user.role };
}

function bearerOf(c: Context): string | undefined {
  return c.req.header("authorization")?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1];
}

async function openSession(tx: ISql, userId: string, at: Date): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await tx`insert into sessions (token_hash, user_id, created_at) values (${hash(token)}, ${userId}, ${at})`;
  return token;
}

function hash(secret: Uint8Array | string): Buffer {
  return createHash("sha256").update(secret).digest();
}

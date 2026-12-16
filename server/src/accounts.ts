// User accounts, session resolution, and zero-knowledge password and recovery endpoints (E3 to E5, E7, U1 to U23).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  encodeBase64,
  isUsername,
  parseEncryptionKey,
  parseLoginBody,
  parsePasswordBody,
  parseRecoveryBody,
  parseRecoveryKeyBody,
  parseResetBody,
  parseSalt,
  parseSigningKey,
  parseUnlockBody,
  type AvailabilityAnswer,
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
import { endSessionEvents } from "./events";
import { requireServerName } from "./server-state";
import { guessForUser, guessFrom } from "./tries";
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

type Verified =
  { kind: "wrong" | "disabled" } | { kind: "too-many-tries"; seconds: number } | { kind: "right"; user: UserRow };

type PublicTried = Verified | { kind: "unknown-user" };
type SignedInTried = Verified | { kind: "logged-out" | "deleted" };

const leaseMs = 7 * 24 * 60 * 60 * 1000;
const proofLength = 32;

export function parseNewUser(body: NewUserBody): NewUser | undefined {
  if (!isUsername(body.username)) return undefined;
  const saltBytes = bytesOf(body.salt);
  const salt = saltBytes && parseSalt(saltBytes);
  const proof = proofOf(body.proof);
  const wrappedKeys = bytesOf(body.wrappedKeys);
  const recoveryProof = proofOf(body.recoveryProof);
  const recoveryWrappedKeys = bytesOf(body.recoveryWrappedKeys);
  const encBytes = bytesOf(body.encryptionKey);
  const encryptionKey = encBytes && parseEncryptionKey(encBytes);
  const signBytes = bytesOf(body.signingKey);
  const signingKey = signBytes && parseSigningKey(signBytes);
  if (!salt || !proof || !wrappedKeys || !recoveryProof || !recoveryWrappedKeys) return undefined;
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
  // Reclaim a lapsed deleted username immediately if the periodic sweeper has not run yet (A14).
  const leaseCutoff = new Date(at.getTime() - leaseMs);
  await tx`delete from users where username = ${user.username} and deleted_at <= ${leaseCutoff}`;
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

/** Reports whether `username` is free, taken, or held for a deleted User whose 7-day lease is still active (U4). */
export async function usernameAvailability(tx: ISql, username: string, at: Date): Promise<AvailabilityAnswer> {
  const [user] = await tx<{ deleted_at: Date | null }[]>`select deleted_at from users where username = ${username}`;
  if (!user) return { state: "free" };
  if (user.deleted_at === null) return { state: "taken" };
  const until = heldUntil(user.deleted_at, at);
  return until === undefined ? { state: "free" } : { state: "held", until: until.toISOString() };
}

/** When the Lease of a User deleted at `deletedAt` ends (A6, A14). */
export function leaseEnd(deletedAt: Date): Date {
  return new Date(deletedAt.getTime() + leaseMs);
}

/** When a User deleted at `deletedAt` is erased (A6, A14), or undefined once that has passed by `at`. */
export function heldUntil(deletedAt: Date, at: Date): Date | undefined {
  const until = leaseEnd(deletedAt);
  return until.getTime() <= at.getTime() ? undefined : until;
}

/** Permanently erases deleted User `user`, as their Lease's end does (A14). */
export async function eraseDeletedUser(tx: ISql, user: string): Promise<void> {
  await tx`delete from users where id = ${user} and deleted_at is not null`;
}

/** Permanently erases deleted Users whose 7-day session lease has elapsed (A14). */
export async function eraseLapsedUsers(sql: ISql, now: Date): Promise<number> {
  const leaseCutoff = new Date(now.getTime() - leaseMs);
  const deleted = await sql`delete from users where deleted_at <= ${leaseCutoff} returning id`;
  return deleted.length;
}

/** The signed-in User behind `c`, or the refusal to answer with. */
export async function requireSignedIn(sql: ISql, c: Context, at: Date): Promise<SignedIn | Response> {
  const session = await sessionOf(sql, c, at);
  return session.state === "signed-in" ? session.user : refuse(c, session.state);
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
    const until = heldUntil(row.deleted_at, now);
    return until === undefined ? { state: "logged-out" } : { state: "deleted", id: row.id, until };
  }
  if (row.disabled) return { state: "disabled" };
  const signingKey = parseSigningKey(row.signing_key);
  if (signingKey === undefined) throw new Error(`Corrupt signing_key stored for user ${row.id}`);
  return {
    state: "signed-in",
    user: { id: row.id, username: row.username, role: row.role, signingKey, session: encodeBase64(tokenHash) },
  };
}

export function accountRoutes(sql: Sql, now: () => Date, trustedProxies: ReadonlySet<string>): Hono {
  const routes = new Hono();

  const withPassword = (
    c: Context,
    proof: Uint8Array,
    answer: (tx: ISql, user: UserRow, at: Date) => Promise<Response>,
  ) =>
    sql.begin(async (tx) => {
      const at = now();
      const session = await sessionOf(tx, c, at);
      if (session.state !== "signed-in") return refuse(c, session.state);
      const tried = await trySignedInProof(tx, session.user.id, proof, at);
      if (tried.kind === "right") return answer(tx, tried.user, at);
      if (tried.kind === "too-many-tries") return refuse(c, "too-many-tries", tried.seconds);
      return refuse(c, tried.kind === "wrong" ? "wrong-password" : tried.kind);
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
    const body = await bodyOf(c, parseLoginBody);
    const proof = body && proofOf(body.proof);
    if (!body || !proof) return refuse(c, "bad-request");
    const address = clientAddress(c, trustedProxies);
    return sql.begin(async (tx) => {
      const at = now();
      const tried = await tryPublicProof(tx, body.username, "password", proof, address, at);
      if (tried.kind !== "right") return refused(c, tried, "wrong-password");
      const session = await sessionFor(tx, tried.user, at);
      const answer: LoginAnswer = { ...session, wrappedKeys: encodeBase64(tried.user.wrapped_keys) };
      return c.json(answer);
    });
  });

  routes.post("/logout", async (c) => {
    const token = bearerOf(c);
    if (token !== undefined) {
      const tokenHash = hash(token);
      await sql.begin(async (tx) => {
        const deleted = await tx`delete from sessions where token_hash = ${tokenHash} returning token_hash`;
        if (deleted.length > 0) {
          await endSessionEvents(tx, encodeBase64(tokenHash));
        }
      });
    }
    return c.body(null, 204);
  });

  routes.post("/recovery", async (c) => {
    const body = await bodyOf(c, parseRecoveryBody);
    const recoveryProof = body && proofOf(body.recoveryProof);
    if (!body || !recoveryProof) return refuse(c, "bad-request");
    const address = clientAddress(c, trustedProxies);
    return sql.begin(async (tx) => {
      const tried = await tryPublicProof(tx, body.username, "recovery key", recoveryProof, address, now());
      if (tried.kind !== "right") return refused(c, tried, "wrong-key");
      const answer: RecoveryAnswer = { recoveryWrappedKeys: encodeBase64(tried.user.recovery_wrapped_keys) };
      return c.json(answer);
    });
  });

  routes.post("/reset", async (c) => {
    const body = await bodyOf(c, parseResetBody);
    const recoveryProof = body && proofOf(body.recoveryProof);
    const proof = body && proofOf(body.proof);
    const wrappedKeys = body && bytesOf(body.wrappedKeys);
    if (!body || !recoveryProof || !proof || !wrappedKeys) return refuse(c, "bad-request");
    const address = clientAddress(c, trustedProxies);
    return sql.begin(async (tx) => {
      const at = now();
      const tried = await tryPublicProof(tx, body.username, "recovery key", recoveryProof, address, at);
      if (tried.kind !== "right") return refused(c, tried, "wrong-key");
      await tx`update users set proof_hash = ${hash(proof)}, wrapped_keys = ${wrappedKeys} where id = ${tried.user.id}`;
      const answer: SessionAnswer = await sessionFor(tx, tried.user, at);
      return c.json(answer);
    });
  });

  routes.post("/me/unlock", async (c) => {
    const body = await bodyOf(c, parseUnlockBody);
    const proof = body && proofOf(body.proof);
    if (!proof) return refuse(c, "bad-request");
    return withPassword(c, proof, async (_, user) => {
      const answer: UnlockAnswer = { wrappedKeys: encodeBase64(user.wrapped_keys) };
      return c.json(answer);
    });
  });

  routes.post("/me/password", async (c) => {
    const body = await bodyOf(c, parsePasswordBody);
    const proof = body && proofOf(body.proof);
    const newProof = body && proofOf(body.newProof);
    const wrappedKeys = body && bytesOf(body.wrappedKeys);
    if (!proof || !newProof || !wrappedKeys) return refuse(c, "bad-request");
    return withPassword(c, proof, async (tx, user) => {
      await tx`update users set proof_hash = ${hash(newProof)}, wrapped_keys = ${wrappedKeys} where id = ${user.id}`;
      return c.body(null, 204);
    });
  });

  routes.post("/me/recovery-key", async (c) => {
    const body = await bodyOf(c, parseRecoveryKeyBody);
    const proof = body && proofOf(body.proof);
    const recoveryProof = body && proofOf(body.recoveryProof);
    const recoveryWrappedKeys = body && bytesOf(body.recoveryWrappedKeys);
    if (!proof || !recoveryProof || !recoveryWrappedKeys) return refuse(c, "bad-request");
    return withPassword(c, proof, async (tx, user, at) => {
      await tx`
        update users
        set recovery_proof_hash = ${hash(recoveryProof)},
            recovery_wrapped_keys = ${recoveryWrappedKeys},
            recovery_key_made_at = ${at}
        where id = ${user.id}`;
      return c.body(null, 204);
    });
  });

  return routes;
}

async function tryPublicProof(
  tx: ISql,
  username: string,
  secret: "password" | "recovery key",
  proof: Uint8Array,
  address: string,
  now: Date,
): Promise<PublicTried> {
  const lookedUp = await guessFrom(tx, address, now, async () => {
    const [user] = await tx<UserRow[]>`
      select id, display_name, role, disabled, proof_hash, wrapped_keys, recovery_proof_hash, recovery_wrapped_keys
      from users where username = ${username} and deleted_at is null for update`;
    return user;
  });
  if (lookedUp.kind === "too-many-tries") return { kind: "too-many-tries", seconds: lookedUp.seconds };
  if (lookedUp.kind === "wrong") return { kind: "unknown-user" };
  return verifyUserProof(tx, lookedUp.found, secret, proof, now);
}

async function trySignedInProof(tx: ISql, userId: string, proof: Uint8Array, now: Date): Promise<SignedInTried> {
  const [user] = await tx<(UserRow & { deleted_at: Date | null })[]>`
    select id, display_name, role, disabled, deleted_at, proof_hash, wrapped_keys,
      recovery_proof_hash, recovery_wrapped_keys
    from users where id = ${userId} for update`;
  if (!user) return { kind: "logged-out" };
  if (user.deleted_at !== null) {
    return heldUntil(user.deleted_at, now) === undefined ? { kind: "logged-out" } : { kind: "deleted" };
  }
  return verifyUserProof(tx, user, "password", proof, now);
}

async function verifyUserProof(
  tx: ISql,
  user: UserRow,
  secret: "password" | "recovery key",
  proof: Uint8Array,
  now: Date,
): Promise<Verified> {
  const expected = secret === "password" ? user.proof_hash : user.recovery_proof_hash;
  const guessed = await guessForUser(tx, user.id, now, () => timingSafeEqual(hash(proof), expected));
  if (guessed.kind === "too-many-tries") return { kind: "too-many-tries", seconds: guessed.seconds };
  if (guessed.kind === "wrong") return { kind: "wrong" };
  return user.disabled ? { kind: "disabled" } : { kind: "right", user };
}

function refused(c: Context, tried: Exclude<PublicTried, { kind: "right" }>, wrong: RefusalCode): Response {
  if (tried.kind === "too-many-tries") return refuse(c, "too-many-tries", tried.seconds);
  return refuse(c, tried.kind === "wrong" ? wrong : tried.kind);
}

async function sessionFor(tx: ISql, user: UserRow, at: Date): Promise<SessionAnswer> {
  const token = await openSession(tx, user.id, at);
  const serverName = await requireServerName(tx);
  return { token, userId: user.id, serverName, displayName: user.display_name, role: user.role };
}

function proofOf(text: string): Uint8Array | undefined {
  const bytes = bytesOf(text);
  return bytes !== undefined && bytes.length === proofLength ? bytes : undefined;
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

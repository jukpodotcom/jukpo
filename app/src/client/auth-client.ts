// Platform-free auth and server client implementing the Bridge contract.
import {
  decodeBase64,
  deriveLoginKeys,
  deriveRecoveryKeys,
  encodeBase64,
  exportUserKeys,
  isInviteToken,
  isUsername,
  newSalt,
  newUserKeys,
  parseAvailabilityAnswer,
  parseCreatedInviteAnswer,
  parseInviteAnswer,
  parseLoginAnswer,
  parsePeopleAnswer,
  parseRecoveryAnswer,
  parseRefusal,
  parseSalt,
  parseSaltAnswer,
  parseServerAnswer,
  parseSessionAnswer,
  parseUnlockAnswer,
  PROTOCOL_HEADER,
  PROTOCOL_VERSION,
  unwrapUserKeys,
  wrapUserKeys,
  type DisplayNameBody,
  type JoinBody,
  type KeyEncryptionKey,
  type LoginBody,
  type NewUserBody,
  type PasswordBody,
  type PeopleAnswer,
  type RecoveryBody,
  type RecoveryKeyBody,
  type RefusalCode,
  type ResetBody,
  type Salt,
  type SessionAnswer,
  type SetupBody,
  type ServerNameBody,
  type SetupCodeBody,
  type UnlockBody,
  type UserChange,
  type UserKeys,
} from "@jukpo/core";
import {
  isRecoveryWords,
  type Account,
  type AccountsBridge,
  type Availability,
  type CreatedInvite,
  type FoundServer,
  type InviteLookup,
  type JoinResult,
  type LoginResult,
  type Newcomer,
  type ResetResult,
  type ServerDirectory,
  type ServerSetup,
  type ServersBridge,
  type SessionRefusal,
  type SetupCheck,
  type SetupResult,
  type SignedIn,
  type TooManyTries,
  type UnlockResult,
} from "../bridge";
import type { HttpClient, SecretStore } from "./ports";
import { isServerOrigin } from "../server-address";
import { createServerMetadata, type MetadataReadTicket, type ServerMetadata } from "./server-metadata";
import { createSessionVault, type SessionVault, type WrappedKeys } from "./sessions";

export type AuthClient = {
  servers: ServersBridge;
  accounts: AccountsBridge;
};

export type AuthClientDeps = {
  secrets: SecretStore;
  fetch: HttpClient;
  vault?: SessionVault;
  timeoutMs?: number;
  /** Shared coordinator for Server name, Display name, and role across sync and admin calls. */
  metadata?: ServerMetadata;
};

type Answer = { status: number; json: unknown };
type Unlocked = { kind: "ok"; keys: UserKeys; salt: Salt; proof: string };

const defaultTimeoutMs = 15_000;

export function createAuthClient({
  secrets,
  fetch,
  vault = createSessionVault(secrets),
  timeoutMs = defaultTimeoutMs,
  metadata = createServerMetadata({ vault }),
}: AuthClientDeps): AuthClient {
  const originWrites = new Map<string, Promise<unknown>>();
  const credentialWrites = new Map<string, Promise<unknown>>();

  function serializeKeyed<T>(queues: Map<string, Promise<unknown>>, key: string, task: () => Promise<T>): Promise<T> {
    const previous = queues.get(key) ?? Promise.resolve();
    const run = previous.then(task, task);
    const done = run.then(
      () => {
        if (queues.get(key) === done) queues.delete(key);
      },
      () => {
        if (queues.get(key) === done) queues.delete(key);
      },
    );
    queues.set(key, done);
    return run;
  }

  const serializeOriginWrite = <T>(origin: string, task: () => Promise<T>): Promise<T> =>
    serializeKeyed(originWrites, origin, task);

  const serializeAccountCredential = <T>(origin: string, username: string, task: () => Promise<T>): Promise<T> =>
    serializeKeyed(credentialWrites, `${origin}\0${username}`, task);

  async function call(
    origin: string,
    method: "GET" | "POST",
    route: string,
    body?: object,
    token?: string,
  ): Promise<Answer> {
    assertOrigin(origin);
    const host = hostOf(origin);
    const headers: Record<string, string> = {
      [PROTOCOL_HEADER]: String(PROTOCOL_VERSION),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
    };
    const response = await fetch(new URL(route, origin).href, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      // Servers never redirect; following one would leak auth proofs to another host.
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((error: unknown) => {
      throw new Error(`Couldn't reach ${host}. Check the address and your connection, then try again.`, {
        cause: error,
      });
    });

    if (!response.headers.has(PROTOCOL_HEADER)) {
      throw new Error(`There's no jukpo server at ${host}. Check the address.`);
    }

    const json: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    const refusal = parseRefusal(json);
    if (refusal?.error === "app-too-old") {
      throw new Error(`${host} needs a newer version of jukpo. Update the app.`);
    }
    if (refusal?.error === "server-too-old") {
      throw new Error(`${host} runs an older version of jukpo. Ask your admin to update the server.`);
    }
    return { status: response.status, json };
  }

  async function asUser(origin: string, username: string, method: "GET" | "POST", route: string, body?: object) {
    assertOrigin(origin);
    const token = await vault.tokenOf(origin, username);
    if (token === undefined) throw new Error(`${hostOf(origin)} has logged this device out. Log in again.`);
    return call(origin, method, route, body, token);
  }

  type WriteScope =
    { kind: "server-name" } | { kind: "display-name"; username: string } | { kind: "user"; username: string };

  async function parseAndSyncDirectory(
    origin: string,
    answer: Answer,
    ticket: MetadataReadTicket,
    mutated?: WriteScope,
  ): Promise<ServerDirectory> {
    const parsed = parsePeopleAnswer(answer.json);
    if (parsed === undefined) return misunderstood(origin);
    const directory = toDirectory(origin, parsed);
    if (directory.kind !== "user") return directory;
    if (mutated === undefined) {
      await metadata.applyRead(ticket, { serverName: directory.serverName, users: directory.users });
    } else if (mutated.kind === "server-name") {
      // Only serverName was mutated; piggybacked Users stay ordered by dispatch time so a delayed response
      // cannot revert a newer role or Display name learned while the rename was in flight.
      await metadata.applyWrite(
        origin,
        { serverName: directory.serverName },
        { ticket, snapshot: { users: directory.users } },
      );
    } else if (mutated.kind === "display-name") {
      // Only the caller's Display name was mutated; role and serverName stay ordered by dispatch time.
      const target = directory.users
        .filter((user) => user.username === mutated.username)
        .map((user) => ({ id: user.id, username: user.username, displayName: user.displayName }));
      await metadata.applyWrite(origin, target.length > 0 ? { users: target } : {}, {
        ticket,
        snapshot: { serverName: directory.serverName, users: directory.users },
      });
    } else {
      const target = directory.users.filter((user) => user.username === mutated.username);
      const others = directory.users.filter((user) => user.username !== mutated.username);
      await metadata.applyWrite(origin, target.length > 0 ? { users: target } : {}, {
        ticket,
        snapshot: { serverName: directory.serverName, users: others },
      });
    }
    return directory;
  }

  async function saltOf(origin: string, username: string): Promise<Salt | "unknown-user" | TooManyTries> {
    if (!isUsername(username)) return "unknown-user";
    const answer = await call(origin, "GET", `/users/${encodeURIComponent(username)}/salt`);
    if (answer.status !== 200) {
      const refused = parseExpectedRefusal(origin, answer, ["unknown-user"]);
      return refused.kind === "too-many-tries" ? refused : "unknown-user";
    }
    const parsed = parseSaltAnswer(answer.json);
    const bytes = parsed === undefined ? undefined : decodeBase64(parsed.salt);
    const salt = bytes === undefined ? undefined : parseSalt(bytes);
    return salt ?? misunderstood(origin);
  }

  async function finishSignIn(
    origin: string,
    username: string,
    sessionAnswer: SessionAnswer,
    keys: UserKeys,
    wrapped: WrappedKeys,
  ): Promise<SignedIn> {
    const exportedBytes = await exportUserKeys(keys);
    let exported: string;
    try {
      exported = encodeBase64(exportedBytes);
    } finally {
      exportedBytes.fill(0);
    }
    const replaced = await vault.keep({
      origin,
      serverName: sessionAnswer.serverName,
      username,
      displayName: sessionAnswer.displayName,
      role: sessionAnswer.role,
      token: sessionAnswer.token,
      userId: sessionAnswer.userId,
      keys: exported,
      salt: wrapped.salt,
      wrappedKeys: wrapped.wrappedKeys,
    });
    if (replaced !== undefined && replaced !== sessionAnswer.token) {
      await call(origin, "POST", "/logout", undefined, replaced).catch(() => undefined);
    }
    const account: Account = {
      serverAddress: origin,
      serverName: sessionAnswer.serverName,
      username,
      displayName: sessionAnswer.displayName,
      role: sessionAnswer.role,
    };
    return { kind: "ok", account };
  }

  async function unlockKeys(
    origin: string,
    username: string,
    password: string,
  ): Promise<Unlocked | Exclude<UnlockResult, { kind: "ok" }>> {
    assertOrigin(origin);
    if (!isUsername(username)) throw new Error(`${hostOf(origin)} no longer has @${username}.`);
    const token = await vault.tokenOf(origin, username);
    if (token === undefined) throw new Error(`${hostOf(origin)} has logged this device out. Log in again.`);
    const salt = await saltOf(origin, username);
    if (salt === "unknown-user") throw new Error(`${hostOf(origin)} no longer has @${username}.`);
    if (!(salt instanceof Uint8Array)) return salt;
    const login = await deriveLoginKeys(password, salt);
    try {
      const proof = encodeBase64(login.authKey);
      const body: UnlockBody = { proof };
      const answer = await call(origin, "POST", "/me/unlock", body, token);
      if (answer.status !== 200) return parseExpectedRefusal(origin, answer, ["wrong-password"]);
      const parsed = parseUnlockAnswer(answer.json);
      const keys =
        parsed === undefined ? undefined : await unwrapBase64Keys(parsed.wrappedKeys, login.keyEncryptionKey);
      if (parsed === undefined || keys === undefined) return misunderstood(origin);
      try {
        await vault.rewrap(origin, username, { salt: encodeBase64(salt), wrappedKeys: parsed.wrappedKeys });
      } catch (error: unknown) {
        zeroUserKeys(keys);
        throw error;
      }
      return { kind: "ok", keys, salt, proof };
    } finally {
      login.authKey.fill(0);
      login.keyEncryptionKey.fill(0);
    }
  }

  return {
    servers: {
      async lookUp(origin: string): Promise<FoundServer> {
        const answer = await call(origin, "GET", "/server");
        if (answer.status !== 200) return misunderstood(origin);
        const parsed = parseServerAnswer(answer.json);
        if (parsed === undefined) return misunderstood(origin);
        return parsed.state === "new" ? { kind: "new" } : { kind: "ready", name: parsed.name };
      },

      async checkSetupCode(origin: string, setupCode: string): Promise<SetupCheck> {
        const body: SetupCodeBody = { setupCode };
        const answer = await call(origin, "POST", "/setup/check", body);
        return answer.status === 204 ? { kind: "ok" } : parseExpectedRefusal(origin, answer, ["wrong-setup-code"]);
      },

      async setUp(origin: string, setup: ServerSetup): Promise<SetupResult> {
        assertOrigin(origin);
        if (!isRecoveryWords(setup.admin.recoveryKey)) {
          throw new RangeError("Recovery key must contain exactly 12 words.");
        }
        const { user, keys } = await buildNewUser(setup.admin);
        try {
          const body: SetupBody = { setupCode: setup.setupCode, serverName: setup.serverName, ...user };
          const answer = await call(origin, "POST", "/setup", body);
          if (answer.status !== 200) return parseExpectedRefusal(origin, answer, ["wrong-setup-code"]);
          const parsed = parseSessionAnswer(answer.json);
          if (parsed === undefined) return misunderstood(origin);
          return await finishSignIn(origin, setup.admin.username, parsed, keys, {
            salt: user.salt,
            wrappedKeys: user.wrappedKeys,
          });
        } finally {
          zeroUserKeys(keys);
        }
      },

      async logIn(origin: string, username: string, password: string): Promise<LoginResult> {
        assertOrigin(origin);
        const salt = await saltOf(origin, username);
        if (salt === "unknown-user") return { kind: "unknown-user" };
        if (!(salt instanceof Uint8Array)) return salt;
        const login = await deriveLoginKeys(password, salt);
        let keys: UserKeys | undefined;
        try {
          const body: LoginBody = { username, proof: encodeBase64(login.authKey) };
          const answer = await call(origin, "POST", "/login", body);
          if (answer.status !== 200) {
            return parseExpectedRefusal(origin, answer, ["unknown-user", "wrong-password", "disabled"]);
          }
          const parsed = parseLoginAnswer(answer.json);
          keys = parsed === undefined ? undefined : await unwrapBase64Keys(parsed.wrappedKeys, login.keyEncryptionKey);
          if (parsed === undefined || keys === undefined) return misunderstood(origin);
          return await finishSignIn(origin, username, parsed, keys, {
            salt: encodeBase64(salt),
            wrappedKeys: parsed.wrappedKeys,
          });
        } finally {
          login.authKey.fill(0);
          login.keyEncryptionKey.fill(0);
          if (keys !== undefined) zeroUserKeys(keys);
        }
      },

      async reset(origin: string, username: string, recoveryKey: string, password: string): Promise<ResetResult> {
        assertOrigin(origin);
        if (!hasTwelveRecoveryWords(recoveryKey)) return { kind: "wrong-key" };
        const salt = await saltOf(origin, username);
        if (salt === "unknown-user") return { kind: "unknown-user" };
        if (!(salt instanceof Uint8Array)) return salt;
        const recovery = await deriveRecoveryKeys(recoveryKey, salt);
        let keys: UserKeys | undefined;
        try {
          const recoveryBody: RecoveryBody = { username, recoveryProof: encodeBase64(recovery.authKey) };
          const found = await call(origin, "POST", "/recovery", recoveryBody);
          if (found.status !== 200) {
            return parseExpectedRefusal(origin, found, ["unknown-user", "wrong-key", "disabled"]);
          }
          const recovered = parseRecoveryAnswer(found.json);
          keys =
            recovered === undefined
              ? undefined
              : await unwrapBase64Keys(recovered.recoveryWrappedKeys, recovery.keyEncryptionKey);
          if (keys === undefined) return misunderstood(origin);
          const login = await deriveLoginKeys(password, salt);
          try {
            const wrappedKeys = encodeBase64(await wrapUserKeys(keys, login.keyEncryptionKey));
            const resetBody: ResetBody = {
              ...recoveryBody,
              proof: encodeBase64(login.authKey),
              wrappedKeys,
            };
            const answer = await call(origin, "POST", "/reset", resetBody);
            if (answer.status !== 200) {
              return parseExpectedRefusal(origin, answer, ["unknown-user", "wrong-key", "disabled"]);
            }
            const parsed = parseSessionAnswer(answer.json);
            if (parsed === undefined) return misunderstood(origin);
            return await finishSignIn(origin, username, parsed, keys, {
              salt: encodeBase64(salt),
              wrappedKeys,
            });
          } finally {
            login.authKey.fill(0);
            login.keyEncryptionKey.fill(0);
          }
        } finally {
          recovery.authKey.fill(0);
          recovery.keyEncryptionKey.fill(0);
          if (keys !== undefined) zeroUserKeys(keys);
        }
      },

      async lookUpInvite(origin: string, token: string): Promise<InviteLookup> {
        assertOrigin(origin);
        if (!isInviteToken(token)) return { kind: "unknown-invite" };
        const answer = await call(origin, "GET", `/invites/${encodeURIComponent(token)}`);
        if (answer.status !== 200) return parseExpectedRefusal(origin, answer, ["unknown-invite"]);
        const parsed = parseInviteAnswer(answer.json);
        if (parsed === undefined) return misunderstood(origin);
        return { kind: parsed.state, serverName: parsed.serverName, invitedBy: parsed.invitedBy };
      },

      async availability(origin: string, token: string, username: string): Promise<Availability> {
        assertOrigin(origin);
        if (!isInviteToken(token)) return { kind: "unknown-invite" };
        const unavailable = (): never => {
          throw new Error(`${hostOf(origin)} didn't say whether @${username} is free.`);
        };
        if (!isUsername(username)) return unavailable();
        const route = `/invites/${encodeURIComponent(token)}/usernames/${encodeURIComponent(username)}`;
        const answer = await call(origin, "GET", route);
        if (answer.status !== 200) {
          return parseExpectedRefusal(origin, answer, ["unknown-invite", "closed-invite"], unavailable);
        }
        const parsed = parseAvailabilityAnswer(answer.json);
        if (parsed === undefined) return unavailable();
        if (parsed.state === "free" || parsed.state === "taken") return { kind: parsed.state };
        const until = Date.parse(parsed.until);
        return Number.isNaN(until) ? unavailable() : { kind: "held", until };
      },

      async join(origin: string, token: string, newcomer: Newcomer): Promise<JoinResult> {
        assertOrigin(origin);
        if (!isInviteToken(token)) return { kind: "unknown-invite" };
        if (!isRecoveryWords(newcomer.recoveryKey)) {
          throw new RangeError("Recovery key must contain exactly 12 words.");
        }
        const { user, keys } = await buildNewUser(newcomer);
        try {
          const body: JoinBody = { token, ...user };
          const answer = await call(origin, "POST", "/join", body);
          if (answer.status !== 200) {
            return parseExpectedRefusal(origin, answer, ["unknown-invite", "closed-invite", "username-unavailable"]);
          }
          const parsed = parseSessionAnswer(answer.json);
          if (parsed === undefined) return misunderstood(origin);
          return await finishSignIn(origin, newcomer.username, parsed, keys, {
            salt: user.salt,
            wrappedKeys: user.wrappedKeys,
          });
        } finally {
          zeroUserKeys(keys);
        }
      },
    },

    accounts: {
      list: () => vault.list(),

      async logOut(origin: string, username: string): Promise<Account[]> {
        assertOrigin(origin);
        const token = await vault.take(origin, username);
        if (token !== undefined) {
          await call(origin, "POST", "/logout", undefined, token).catch(() => undefined);
        }
        return vault.list();
      },

      async unlock(origin: string, username: string, password: string): Promise<UnlockResult> {
        const result = await unlockKeys(origin, username, password);
        if (result.kind !== "ok") return result;
        zeroUserKeys(result.keys);
        return { kind: "ok" };
      },

      changePassword(
        origin: string,
        username: string,
        currentPassword: string,
        newPassword: string,
      ): Promise<UnlockResult> {
        return serializeAccountCredential(origin, username, async () => {
          const unlocked = await unlockKeys(origin, username, currentPassword);
          if (unlocked.kind !== "ok") return unlocked;
          let login: Awaited<ReturnType<typeof deriveLoginKeys>> | undefined;
          try {
            login = await deriveLoginKeys(newPassword, unlocked.salt);
            const wrappedKeys = encodeBase64(await wrapUserKeys(unlocked.keys, login.keyEncryptionKey));
            const body: PasswordBody = {
              proof: unlocked.proof,
              newProof: encodeBase64(login.authKey),
              wrappedKeys,
            };
            const answer = await asUser(origin, username, "POST", "/me/password", body);
            if (answer.status !== 204) return parseExpectedRefusal(origin, answer, ["wrong-password"]);
            await vault.rewrap(origin, username, { salt: encodeBase64(unlocked.salt), wrappedKeys });
            return { kind: "ok" };
          } finally {
            login?.authKey.fill(0);
            login?.keyEncryptionKey.fill(0);
            zeroUserKeys(unlocked.keys);
          }
        });
      },

      replaceRecoveryKey(
        origin: string,
        username: string,
        password: string,
        words: readonly string[],
      ): Promise<UnlockResult> {
        assertOrigin(origin);
        if (!isRecoveryWords(words)) {
          return Promise.reject(new RangeError("Recovery key must contain exactly 12 words."));
        }
        return serializeAccountCredential(origin, username, async () => {
          const unlocked = await unlockKeys(origin, username, password);
          if (unlocked.kind !== "ok") return unlocked;
          let recovery: Awaited<ReturnType<typeof deriveRecoveryKeys>> | undefined;
          try {
            recovery = await deriveRecoveryKeys(words.join(" "), unlocked.salt);
            const body: RecoveryKeyBody = {
              proof: unlocked.proof,
              recoveryProof: encodeBase64(recovery.authKey),
              recoveryWrappedKeys: encodeBase64(await wrapUserKeys(unlocked.keys, recovery.keyEncryptionKey)),
            };
            const answer = await asUser(origin, username, "POST", "/me/recovery-key", body);
            return answer.status === 204 ? { kind: "ok" } : parseExpectedRefusal(origin, answer, ["wrong-password"]);
          } finally {
            recovery?.authKey.fill(0);
            recovery?.keyEncryptionKey.fill(0);
            zeroUserKeys(unlocked.keys);
          }
        });
      },

      async createInvite(origin: string, username: string): Promise<CreatedInvite> {
        const answer = await asUser(origin, username, "POST", "/invites");
        if (answer.status !== 200) {
          const refused = parseRefusal(answer.json);
          if (refused?.error === "not-admin") {
            throw new Error(`Only an admin on ${hostOf(origin)} can create invites.`);
          }
          throwSignedInRefusal(origin, refused?.error);
        }
        const parsed = parseCreatedInviteAnswer(answer.json);
        const expiresAt = parsed === undefined ? Number.NaN : Date.parse(parsed.expiresAt);
        if (parsed === undefined || Number.isNaN(expiresAt)) return misunderstood(origin);
        return { token: parsed.token, expiresAt };
      },

      async revokeInvite(origin: string, username: string, token: string): Promise<void> {
        assertOrigin(origin);
        if (!isInviteToken(token)) {
          throw new Error(`That invite no longer exists on ${hostOf(origin)}.`);
        }
        const answer = await asUser(origin, username, "POST", `/invites/${encodeURIComponent(token)}/revoke`);
        if (answer.status === 204) return;
        const refused = parseRefusal(answer.json);
        if (refused?.error === "not-admin") {
          throw new Error(`Only an admin on ${hostOf(origin)} can revoke invites.`);
        }
        if (refused?.error === "unknown-invite") {
          throw new Error(`That invite no longer exists on ${hostOf(origin)}.`);
        }
        throwSignedInRefusal(origin, refused?.error);
      },

      async serverDirectory(origin: string, username: string): Promise<ServerDirectory> {
        assertOrigin(origin);
        const ticket = metadata.beginRead(origin);
        const token = await vault.tokenOf(origin, username);
        if (token === undefined) return { kind: "refused", reason: "logged-out" };
        const answer = await call(origin, "GET", "/people", undefined, token);
        if (answer.status !== 200) {
          const code = parseRefusal(answer.json)?.error;
          if (isSessionRefusal(code)) return { kind: "refused", reason: code };
          return misunderstood(origin);
        }
        return parseAndSyncDirectory(origin, answer, ticket);
      },

      changeDisplayName(origin: string, username: string, displayName: string): Promise<ServerDirectory> {
        assertOrigin(origin);
        return serializeOriginWrite(origin, async () => {
          const ticket = metadata.beginRead(origin);
          const body: DisplayNameBody = { displayName };
          const answer = await asUser(origin, username, "POST", "/me/display-name", body);
          if (answer.status === 200) {
            return parseAndSyncDirectory(origin, answer, ticket, { kind: "display-name", username });
          }
          const refused = parseRefusal(answer.json)?.error;
          throwSignedInRefusal(origin, refused);
        });
      },

      renameServer(origin: string, username: string, name: string): Promise<ServerDirectory> {
        const blank = "The server name can't be blank.";
        if (name.trim() === "") return Promise.reject(new RangeError(blank));
        assertOrigin(origin);
        return serializeOriginWrite(origin, async () => {
          const ticket = metadata.beginRead(origin);
          const body: ServerNameBody = { name };
          const answer = await asUser(origin, username, "POST", "/server/name", body);
          if (answer.status === 200) return parseAndSyncDirectory(origin, answer, ticket, { kind: "server-name" });
          const refused = parseRefusal(answer.json)?.error;
          if (refused === "bad-request") throw new RangeError(blank);
          throwAdminRefusal(origin, refused);
        });
      },

      changeUser(
        origin: string,
        username: string,
        targetUsername: string,
        change: UserChange,
      ): Promise<ServerDirectory> {
        assertOrigin(origin);
        const gone =
          change === "restore"
            ? `The 7 days to undo deleting @${targetUsername} have passed.`
            : `${hostOf(origin)} no longer has @${targetUsername}.`;
        if (!isUsername(targetUsername)) return Promise.reject(new Error(gone));
        return serializeOriginWrite(origin, async () => {
          const ticket = metadata.beginRead(origin);
          const route = `/users/${encodeURIComponent(targetUsername)}/${change}`;
          const answer = await asUser(origin, username, "POST", route);
          if (answer.status === 200) {
            return parseAndSyncDirectory(origin, answer, ticket, { kind: "user", username: targetUsername });
          }
          const refused = parseRefusal(answer.json)?.error;
          if (refused === "unknown-user") throw new Error(gone);
          throwAdminRefusal(origin, refused);
        });
      },
    },
  };
}

function toDirectory(origin: string, answer: PeopleAnswer): ServerDirectory {
  const time = (iso: string): number => {
    const parsed = Date.parse(iso);
    return Number.isNaN(parsed) ? misunderstood(origin) : parsed;
  };
  if (answer.state === "deleted") return { kind: "deleted", heldUntil: time(answer.until) };
  return {
    kind: "user",
    serverName: answer.serverName,
    users: answer.users.map(({ id, username, displayName, role, disabled }) => ({
      id,
      username,
      displayName,
      role,
      disabled,
    })),
    deleted: answer.deleted.map(({ username, displayName, until }) => ({
      username,
      displayName,
      heldUntil: time(until),
    })),
    invites: answer.invites.map(({ token, expiresAt, createdBy }) => ({
      token,
      expiresAt: time(expiresAt),
      createdBy,
    })),
  };
}

function throwAdminRefusal(origin: string, code: RefusalCode | undefined): never {
  if (code === "not-admin") throw new Error(`You're no longer an admin on ${hostOf(origin)}.`);
  if (code === "own-user") throw new Error("Ask another admin to change your own account.");
  throwSignedInRefusal(origin, code);
}

async function buildNewUser(person: Newcomer): Promise<{ user: NewUserBody; keys: UserKeys }> {
  const salt = await newSalt();
  const keys = await newUserKeys();
  let password: Awaited<ReturnType<typeof deriveLoginKeys>> | undefined;
  let recovery: Awaited<ReturnType<typeof deriveRecoveryKeys>> | undefined;
  try {
    password = await deriveLoginKeys(person.password, salt);
    recovery = await deriveRecoveryKeys(person.recoveryKey.join(" "), salt);
    const user: NewUserBody = {
      username: person.username,
      displayName: person.displayName,
      salt: encodeBase64(salt),
      proof: encodeBase64(password.authKey),
      wrappedKeys: encodeBase64(await wrapUserKeys(keys, password.keyEncryptionKey)),
      recoveryProof: encodeBase64(recovery.authKey),
      recoveryWrappedKeys: encodeBase64(await wrapUserKeys(keys, recovery.keyEncryptionKey)),
      encryptionKey: encodeBase64(keys.encryption.publicKey),
      signingKey: encodeBase64(keys.signing.publicKey),
    };
    return { user, keys };
  } catch (error: unknown) {
    zeroUserKeys(keys);
    throw error;
  } finally {
    password?.authKey.fill(0);
    password?.keyEncryptionKey.fill(0);
    recovery?.authKey.fill(0);
    recovery?.keyEncryptionKey.fill(0);
  }
}

async function unwrapBase64Keys(encoded: string, keyEncryptionKey: KeyEncryptionKey): Promise<UserKeys | undefined> {
  const bytes = decodeBase64(encoded);
  return bytes === undefined ? undefined : unwrapUserKeys(bytes, keyEncryptionKey);
}

function hasTwelveRecoveryWords(text: string): boolean {
  return isRecoveryWords(text.match(/[a-z]+/gi) ?? []);
}

function zeroUserKeys(keys: UserKeys): void {
  keys.encryption.privateKey.fill(0);
  keys.signing.privateKey.fill(0);
}

function parseExpectedRefusal<Code extends RefusalCode>(
  origin: string,
  answer: Answer,
  expected: readonly Code[],
  onUnexpected?: () => never,
): { kind: Code } | TooManyTries {
  const refused = parseRefusal(answer.json);
  if (refused?.error === "too-many-tries" && refused.retryAfter !== undefined) {
    return { kind: "too-many-tries", seconds: refused.retryAfter };
  }
  const matched = expected.find((candidate) => candidate === refused?.error);
  if (matched !== undefined) return { kind: matched };
  if (onUnexpected !== undefined) return onUnexpected();
  throwSignedInRefusal(origin, refused?.error);
}

function isSessionRefusal(code: RefusalCode | undefined): code is SessionRefusal {
  return code === "logged-out" || code === "disabled" || code === "deleted";
}

function throwSignedInRefusal(origin: string, code: RefusalCode | undefined): never {
  if (code === "logged-out") throw new Error(`${hostOf(origin)} has logged this device out. Log in again.`);
  if (code === "disabled") throw new Error(`An admin disabled this account on ${hostOf(origin)}.`);
  if (code === "deleted") throw new Error(`An admin removed this account from ${hostOf(origin)}.`);
  return misunderstood(origin);
}

function assertOrigin(origin: string): void {
  if (!isServerOrigin(origin)) {
    throw new Error("Use an https:// address, so nobody between you and your server can read it.");
  }
}

function hostOf(origin: string): string {
  return new URL(origin).host;
}

function misunderstood(origin: string): never {
  throw new Error(`${hostOf(origin)} gave an answer this app doesn't understand.`);
}

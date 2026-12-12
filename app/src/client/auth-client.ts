// Platform-free auth and server client implementing the Slice 1 Bridge contract.
import {
  decodeBase64,
  deriveLoginKeys,
  deriveRecoveryKeys,
  encodeBase64,
  exportUserKeys,
  newSalt,
  newUserKeys,
  parseAvailabilityAnswer,
  parseCreatedInviteAnswer,
  parseInviteAnswer,
  parseLoginAnswer,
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
  type JoinBody,
  type LoginBody,
  type NewUserBody,
  type PasswordBody,
  type RecoveryBody,
  type RecoveryKeyBody,
  type RefusalCode,
  type ResetBody,
  type Salt,
  type SessionAnswer,
  type SetupBody,
  type SetupCodeBody,
  type UnlockBody,
  type UserKeys,
} from "@jukpo/core";
import type {
  Account,
  Availability,
  Bridge,
  CreatedInvite,
  FoundServer,
  InviteLookup,
  JoinResult,
  LoginResult,
  Newcomer,
  ResetResult,
  ServerSetup,
  SetupCheck,
  SetupResult,
  SignedIn,
  TooManyTries,
  UnlockResult,
} from "../bridge";
import type { HttpClient, SecretStore } from "./ports";
import { isServerOrigin } from "./server-address";
import { createSessionVault, type Session, type WrappedKeys } from "./sessions";

export type AuthClient = Bridge & {
  session(origin: string, username: string): Promise<Session | undefined>;
  isPassword(origin: string, username: string, password: string): Promise<boolean>;
};

export type AuthClientDeps = {
  secrets: SecretStore;
  fetch: HttpClient;
  timeoutMs?: number;
};

type Answer = { status: number; json: unknown };
type Unlocked = { kind: "ok"; keys: UserKeys; salt: Salt; proof: string };

const defaultTimeoutMs = 15_000;

export function createAuthClient({ secrets, fetch, timeoutMs = defaultTimeoutMs }: AuthClientDeps): AuthClient {
  const vault = createSessionVault(secrets);

  async function call(
    origin: string,
    method: "GET" | "POST",
    route: string,
    body?: object,
    token?: string,
  ): Promise<Answer> {
    if (!isServerOrigin(origin)) {
      throw new Error("Use an https:// address, so nobody between you and your server can read it.");
    }
    const host = new URL(origin).host;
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
    const token = await vault.tokenOf(origin, username);
    return call(origin, method, route, body, token);
  }

  async function saltOf(origin: string, username: string): Promise<Salt | "unknown-user" | TooManyTries> {
    const answer = await call(origin, "GET", `/users/${encodeURIComponent(username)}/salt`);
    if (answer.status !== 200) {
      const refused = parseExpectedRefusal(origin, answer, ["unknown-user"]);
      return refused.kind === "too-many-tries" ? refused : "unknown-user";
    }
    const parsed = parseSaltAnswer(answer.json);
    const bytes = parsed === undefined ? undefined : decodeBase64(parsed.salt);
    const salt = bytes === undefined ? undefined : await parseSalt(bytes);
    return salt ?? misunderstood(origin);
  }

  async function finishSignIn(
    origin: string,
    username: string,
    sessionAnswer: SessionAnswer,
    keys: UserKeys,
    wrapped: WrappedKeys,
  ): Promise<SignedIn> {
    const exported = encodeBase64(await exportUserKeys(keys));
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
    const salt = await saltOf(origin, username);
    if (salt === "unknown-user") throw new Error(`${hostOf(origin)} no longer has @${username}.`);
    if (!(salt instanceof Uint8Array)) return salt;
    const login = await deriveLoginKeys(password, salt);
    const proof = encodeBase64(login.authKey);
    const body: UnlockBody = { proof };
    const answer = await asUser(origin, username, "POST", "/me/unlock", body);
    if (answer.status !== 200) return parseExpectedRefusal(origin, answer, ["wrong-password"]);
    const parsed = parseUnlockAnswer(answer.json);
    const wrappedBytes = parsed === undefined ? undefined : decodeBase64(parsed.wrappedKeys);
    const keys = wrappedBytes === undefined ? undefined : await unwrapUserKeys(wrappedBytes, login.keyEncryptionKey);
    if (parsed === undefined || keys === undefined) return misunderstood(origin);
    await vault.rewrap(origin, username, { salt: encodeBase64(salt), wrappedKeys: parsed.wrappedKeys });
    return { kind: "ok", keys, salt, proof };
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
        const { user, keys } = await buildNewUser(setup.admin);
        const body: SetupBody = { setupCode: setup.setupCode, serverName: setup.serverName, ...user };
        const answer = await call(origin, "POST", "/setup", body);
        if (answer.status !== 200) return parseExpectedRefusal(origin, answer, ["wrong-setup-code"]);
        const parsed = parseSessionAnswer(answer.json);
        if (parsed === undefined) return misunderstood(origin);
        return finishSignIn(origin, setup.admin.username, parsed, keys, {
          salt: user.salt,
          wrappedKeys: user.wrappedKeys,
        });
      },

      async logIn(origin: string, username: string, password: string): Promise<LoginResult> {
        const salt = await saltOf(origin, username);
        if (salt === "unknown-user") return { kind: "unknown-user" };
        if (!(salt instanceof Uint8Array)) return salt;
        const login = await deriveLoginKeys(password, salt);
        const body: LoginBody = { username, proof: encodeBase64(login.authKey) };
        const answer = await call(origin, "POST", "/login", body);
        if (answer.status !== 200) {
          return parseExpectedRefusal(origin, answer, ["unknown-user", "wrong-password", "disabled"]);
        }
        const parsed = parseLoginAnswer(answer.json);
        const wrappedBytes = parsed === undefined ? undefined : decodeBase64(parsed.wrappedKeys);
        const keys =
          wrappedBytes === undefined ? undefined : await unwrapUserKeys(wrappedBytes, login.keyEncryptionKey);
        if (parsed === undefined || keys === undefined) return misunderstood(origin);
        return finishSignIn(origin, username, parsed, keys, {
          salt: encodeBase64(salt),
          wrappedKeys: parsed.wrappedKeys,
        });
      },

      async reset(origin: string, username: string, recoveryKey: string, password: string): Promise<ResetResult> {
        const salt = await saltOf(origin, username);
        if (salt === "unknown-user") return { kind: "unknown-user" };
        if (!(salt instanceof Uint8Array)) return salt;
        const recovery = await deriveRecoveryKeys(recoveryKey, salt);
        const recoveryBody: RecoveryBody = { username, recoveryProof: encodeBase64(recovery.authKey) };
        const found = await call(origin, "POST", "/recovery", recoveryBody);
        if (found.status !== 200) {
          return parseExpectedRefusal(origin, found, ["unknown-user", "wrong-key", "disabled"]);
        }
        const recovered = parseRecoveryAnswer(found.json);
        const recoveryWrappedBytes = recovered === undefined ? undefined : decodeBase64(recovered.recoveryWrappedKeys);
        const keys =
          recoveryWrappedBytes === undefined
            ? undefined
            : await unwrapUserKeys(recoveryWrappedBytes, recovery.keyEncryptionKey);
        if (keys === undefined) return misunderstood(origin);
        const login = await deriveLoginKeys(password, salt);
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
        return finishSignIn(origin, username, parsed, keys, {
          salt: encodeBase64(salt),
          wrappedKeys,
        });
      },

      async lookUpInvite(origin: string, token: string): Promise<InviteLookup> {
        const answer = await call(origin, "GET", `/invites/${encodeURIComponent(token)}`);
        if (answer.status !== 200) return parseExpectedRefusal(origin, answer, ["unknown-invite"]);
        const parsed = parseInviteAnswer(answer.json);
        if (parsed === undefined) return misunderstood(origin);
        return { kind: parsed.state, serverName: parsed.serverName, invitedBy: parsed.invitedBy };
      },

      async availability(origin: string, token: string, username: string): Promise<Availability> {
        const route = `/invites/${encodeURIComponent(token)}/usernames/${encodeURIComponent(username)}`;
        const answer = await call(origin, "GET", route);
        if (answer.status !== 200) {
          throw new Error(`${hostOf(origin)} didn't say whether @${username} is free.`);
        }
        const parsed = parseAvailabilityAnswer(answer.json);
        if (parsed === undefined) {
          throw new Error(`${hostOf(origin)} didn't say whether @${username} is free.`);
        }
        if (parsed.state === "free" || parsed.state === "taken") return { kind: parsed.state };
        const until = Date.parse(parsed.until);
        if (Number.isNaN(until)) {
          throw new Error(`${hostOf(origin)} didn't say whether @${username} is free.`);
        }
        return { kind: "held", until };
      },

      async join(origin: string, token: string, newcomer: Newcomer): Promise<JoinResult> {
        const { user, keys } = await buildNewUser(newcomer);
        const body: JoinBody = { token, ...user };
        const answer = await call(origin, "POST", "/join", body);
        if (answer.status !== 200) {
          return parseExpectedRefusal(origin, answer, ["unknown-invite", "closed-invite", "username-unavailable"]);
        }
        const parsed = parseSessionAnswer(answer.json);
        if (parsed === undefined) return misunderstood(origin);
        return finishSignIn(origin, newcomer.username, parsed, keys, {
          salt: user.salt,
          wrappedKeys: user.wrappedKeys,
        });
      },
    },

    accounts: {
      list: () => vault.list(),

      async logOut(origin: string, username: string): Promise<Account[]> {
        const token = await vault.take(origin, username);
        if (token !== undefined) {
          await call(origin, "POST", "/logout", undefined, token).catch(() => undefined);
        }
        return vault.list();
      },

      async unlock(origin: string, username: string, password: string): Promise<UnlockResult> {
        const result = await unlockKeys(origin, username, password);
        return result.kind === "ok" ? { kind: "ok" } : result;
      },

      async changePassword(
        origin: string,
        username: string,
        currentPassword: string,
        newPassword: string,
      ): Promise<UnlockResult> {
        const unlocked = await unlockKeys(origin, username, currentPassword);
        if (unlocked.kind !== "ok") return unlocked;
        const login = await deriveLoginKeys(newPassword, unlocked.salt);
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
      },

      async replaceRecoveryKey(
        origin: string,
        username: string,
        password: string,
        words: readonly string[],
      ): Promise<UnlockResult> {
        const unlocked = await unlockKeys(origin, username, password);
        if (unlocked.kind !== "ok") return unlocked;
        const recovery = await deriveRecoveryKeys(words.join(" "), unlocked.salt);
        const body: RecoveryKeyBody = {
          proof: unlocked.proof,
          recoveryProof: encodeBase64(recovery.authKey),
          recoveryWrappedKeys: encodeBase64(await wrapUserKeys(unlocked.keys, recovery.keyEncryptionKey)),
        };
        const answer = await asUser(origin, username, "POST", "/me/recovery-key", body);
        return answer.status === 204 ? { kind: "ok" } : parseExpectedRefusal(origin, answer, ["wrong-password"]);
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
    },

    session: (origin: string, username: string) => vault.session(origin, username),
    isPassword: (origin: string, username: string, password: string) => vault.isPassword(origin, username, password),
  };
}

async function buildNewUser(person: Newcomer): Promise<{ user: NewUserBody; keys: UserKeys }> {
  const salt = await newSalt();
  const keys = await newUserKeys();
  const password = await deriveLoginKeys(person.password, salt);
  const recovery = await deriveRecoveryKeys(person.recoveryKey.join(" "), salt);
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
}

function parseExpectedRefusal<Code extends RefusalCode>(
  origin: string,
  answer: Answer,
  expected: readonly Code[],
): { kind: Code } | TooManyTries {
  const refused = parseRefusal(answer.json);
  if (refused?.error === "too-many-tries" && refused.retryAfter !== undefined) {
    return { kind: "too-many-tries", seconds: refused.retryAfter };
  }
  const matched = expected.find((candidate) => candidate === refused?.error);
  if (matched !== undefined) return { kind: matched };
  throwSignedInRefusal(origin, refused?.error);
}

function throwSignedInRefusal(origin: string, code: RefusalCode | undefined): never {
  if (code === "logged-out") throw new Error(`${hostOf(origin)} has logged this device out. Log in again.`);
  if (code === "disabled") throw new Error(`An admin disabled this account on ${hostOf(origin)}.`);
  if (code === "deleted") throw new Error(`An admin removed this account from ${hostOf(origin)}.`);
  return misunderstood(origin);
}

function hostOf(origin: string): string {
  return new URL(origin).host;
}

function misunderstood(origin: string): never {
  throw new Error(`${hostOf(origin)} gave an answer this app doesn't understand.`);
}

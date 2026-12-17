// Platform-free session vault persisted through an async SecretStore port.
import {
  decodeBase64,
  deriveLoginKeys,
  hasExactStrings,
  importUserKeys,
  isUsername,
  parseSalt,
  unwrapUserKeys,
  type UserKeys,
} from "@jukpo/core";
import type { Account, Role } from "../bridge";
import type { SecretStore } from "./ports";
import { isServerOrigin } from "../server-address";

export type WrappedKeys = {
  salt: string;
  wrappedKeys: string;
};

export type StoredSession = {
  origin: string;
  serverName: string;
  username: string;
  displayName: string;
  role: Role;
  token: string;
  userId: string;
  keys: string;
  salt: string;
  wrappedKeys: string;
};

export type Session = {
  token: string;
  userId: string;
  keys: UserKeys;
};

export type AccountMetadata = { serverName?: string; displayName?: string; role?: Role };

export type AccountMetadataChange = { username: string; metadata: AccountMetadata };

export type DirectoryPersonMetadata = { username: string; displayName: string; role: Role };

export type SessionVault = {
  list(): Promise<Account[]>;
  tokenOf(origin: string, username: string): Promise<string | undefined>;
  session(origin: string, username: string): Promise<Session | undefined>;
  isPassword(origin: string, username: string, password: string): Promise<boolean>;
  keep(entry: StoredSession): Promise<string | undefined>;
  rewrap(origin: string, username: string, wrapped: WrappedKeys): Promise<void>;
  take(origin: string, username: string): Promise<string | undefined>;
  /**
   * Saves the Account's latest metadata, a Server name for every Account on `origin`, and says whether anything
   * changed. An Account no longer kept is left alone.
   */
  updateMetadata(origin: string, username: string, update: AccountMetadata): Promise<boolean>;
  /**
   * Applies `serverName` and each matching User's Display name and role across every kept Account on `origin`,
   * returning the Accounts whose stored metadata changed.
   */
  syncServerDirectory(
    origin: string,
    serverName: string,
    users: readonly DirectoryPersonMetadata[],
  ): Promise<AccountMetadataChange[]>;
};

const storedFields = [
  "origin",
  "serverName",
  "username",
  "displayName",
  "role",
  "token",
  "userId",
  "keys",
  "salt",
  "wrappedKeys",
] as const;

const sessionKey = (origin: string, username: string): string => `${username} ${origin}`;

export function createSessionVault(secrets: SecretStore): SessionVault {
  // Serialize read-modify-write mutations so concurrent logins or logouts never clobber each other.
  let queue: Promise<unknown> = Promise.resolve();

  function serialized<T>(task: () => Promise<T>): Promise<T> {
    const next = queue.then(task, task);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async function readAll(): Promise<Map<string, StoredSession>> {
    const raw = await secrets.read();
    if (raw === undefined || raw.trim() === "") return new Map();
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error: unknown) {
      throw new Error("Saved session vault is corrupted and could not be read.", { cause: error });
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("Saved session vault is corrupted and could not be read.");
    }
    const version = Reflect.get(parsed, "version");
    const entries = Reflect.get(parsed, "sessions");
    if (version !== 1 || typeof entries !== "object" || entries === null || Array.isArray(entries)) {
      throw new Error("Saved session vault has an unsupported format.");
    }
    // Skip malformed or insecure individual entries so other saved accounts remain recoverable.
    const valid = new Map<string, StoredSession>();
    for (const value of Object.values(entries)) {
      const entry = parseStoredSession(value);
      if (entry !== undefined) valid.set(sessionKey(entry.origin, entry.username), entry);
    }
    return valid;
  }

  async function writeAll(sessions: Map<string, StoredSession>): Promise<void> {
    await secrets.write(JSON.stringify({ version: 1, sessions: Object.fromEntries(sessions) }));
  }

  return {
    async list(): Promise<Account[]> {
      const all = await serialized(readAll);
      return [...all.values()].map((entry) => ({
        serverAddress: entry.origin,
        serverName: entry.serverName,
        username: entry.username,
        displayName: entry.displayName,
        role: entry.role,
      }));
    },

    async tokenOf(origin: string, username: string): Promise<string | undefined> {
      const all = await serialized(readAll);
      return all.get(sessionKey(origin, username))?.token;
    },

    async session(origin: string, username: string): Promise<Session | undefined> {
      const all = await serialized(readAll);
      const entry = all.get(sessionKey(origin, username));
      if (entry === undefined) return undefined;
      const keyBytes = decodeBase64(entry.keys);
      if (keyBytes === undefined) return undefined;
      try {
        const keys = await importUserKeys(keyBytes);
        return keys === undefined ? undefined : { token: entry.token, userId: entry.userId, keys };
      } finally {
        keyBytes.fill(0);
      }
    },

    async isPassword(origin: string, username: string, password: string): Promise<boolean> {
      const all = await serialized(readAll);
      const entry = all.get(sessionKey(origin, username));
      if (entry === undefined) return false;
      const saltBytes = decodeBase64(entry.salt);
      const wrappedBytes = decodeBase64(entry.wrappedKeys);
      if (saltBytes === undefined || wrappedBytes === undefined) return false;
      const salt = parseSalt(saltBytes);
      if (salt === undefined) return false;
      const derived = await deriveLoginKeys(password, salt);
      let unwrapped: UserKeys | undefined;
      try {
        unwrapped = await unwrapUserKeys(wrappedBytes, derived.keyEncryptionKey);
        return unwrapped !== undefined;
      } finally {
        derived.authKey.fill(0);
        derived.keyEncryptionKey.fill(0);
        unwrapped?.encryption.privateKey.fill(0);
        unwrapped?.signing.privateKey.fill(0);
      }
    },

    keep(entry: StoredSession): Promise<string | undefined> {
      return serialized(async () => {
        const all = await readAll();
        const key = sessionKey(entry.origin, entry.username);
        const replaced = all.get(key)?.token;
        all.set(key, entry);
        await writeAll(all);
        return replaced;
      });
    },

    rewrap(origin: string, username: string, wrapped: WrappedKeys): Promise<void> {
      return serialized(async () => {
        const all = await readAll();
        const key = sessionKey(origin, username);
        const current = all.get(key);
        if (current === undefined) return;
        all.set(key, { ...current, ...wrapped });
        await writeAll(all);
      });
    },

    updateMetadata(origin: string, username: string, update: AccountMetadata): Promise<boolean> {
      return serialized(async () => {
        const all = await readAll();
        let changed = false;
        for (const [key, current] of all) {
          if (current.origin !== origin) continue;
          const own = current.username === username;
          const next: StoredSession = {
            ...current,
            serverName: update.serverName ?? current.serverName,
            displayName: (own ? update.displayName : undefined) ?? current.displayName,
            role: (own ? update.role : undefined) ?? current.role,
          };
          if (storedFields.every((field) => next[field] === current[field])) continue;
          all.set(key, next);
          changed = true;
        }
        if (changed) await writeAll(all);
        return changed;
      });
    },

    syncServerDirectory(
      origin: string,
      serverName: string,
      users: readonly DirectoryPersonMetadata[],
    ): Promise<AccountMetadataChange[]> {
      return serialized(async () => {
        const all = await readAll();
        const byUsername = new Map(users.map((user) => [user.username, user]));
        const changes: AccountMetadataChange[] = [];
        for (const [key, current] of all) {
          if (current.origin !== origin) continue;
          const person = byUsername.get(current.username);
          const next: StoredSession = {
            ...current,
            serverName,
            displayName: person?.displayName ?? current.displayName,
            role: person?.role ?? current.role,
          };
          if (storedFields.every((field) => next[field] === current[field])) continue;
          all.set(key, next);
          changes.push({
            username: current.username,
            metadata: { serverName: next.serverName, displayName: next.displayName, role: next.role },
          });
        }
        if (changes.length > 0) await writeAll(all);
        return changes;
      });
    },

    take(origin: string, username: string): Promise<string | undefined> {
      return serialized(async () => {
        const all = await readAll();
        const key = sessionKey(origin, username);
        const current = all.get(key);
        if (current === undefined) return undefined;
        all.delete(key);
        await writeAll(all);
        return current.token;
      });
    },
  };
}

function parseStoredSession(value: unknown): StoredSession | undefined {
  if (!hasExactStrings(value, storedFields)) return undefined;
  if (!isServerOrigin(value.origin) || !isUsername(value.username)) return undefined;
  if (value.role !== "admin" && value.role !== "user") return undefined;
  return {
    origin: value.origin,
    serverName: value.serverName,
    username: value.username,
    displayName: value.displayName,
    role: value.role,
    token: value.token,
    userId: value.userId,
    keys: value.keys,
    salt: value.salt,
    wrappedKeys: value.wrappedKeys,
  };
}

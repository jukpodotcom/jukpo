// Platform-free session vault persisted through an async SecretStore port.
import {
  decodeBase64,
  deriveLoginKeys,
  hasExactStrings,
  importUserKeys,
  parseSalt,
  unwrapUserKeys,
  type UserKeys,
} from "@jukpo/core";
import type { Account, Role } from "../bridge";
import type { SecretStore } from "./ports";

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

export type SessionVault = {
  list(): Promise<Account[]>;
  tokenOf(origin: string, username: string): Promise<string | undefined>;
  session(origin: string, username: string): Promise<Session | undefined>;
  isPassword(origin: string, username: string, password: string): Promise<boolean>;
  keep(entry: StoredSession): Promise<string | undefined>;
  rewrap(origin: string, username: string, wrapped: WrappedKeys): Promise<void>;
  take(origin: string, username: string): Promise<string | undefined>;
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

  async function readAll(): Promise<Record<string, StoredSession>> {
    const raw = await secrets.read();
    if (raw === undefined || raw.trim() === "") return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {};
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const entries = Reflect.get(parsed, "sessions");
    if (typeof entries !== "object" || entries === null || Array.isArray(entries)) return {};
    const valid: Record<string, StoredSession> = {};
    for (const [key, value] of Object.entries(entries)) {
      const entry = parseStoredSession(value);
      if (entry !== undefined) valid[key] = entry;
    }
    return valid;
  }

  async function writeAll(sessions: Record<string, StoredSession>): Promise<void> {
    await secrets.write(JSON.stringify({ version: 1, sessions }));
  }

  return {
    async list(): Promise<Account[]> {
      const all = await serialized(readAll);
      return Object.values(all).map((entry) => ({
        serverAddress: entry.origin,
        serverName: entry.serverName,
        username: entry.username,
        displayName: entry.displayName,
        role: entry.role,
      }));
    },

    async tokenOf(origin: string, username: string): Promise<string | undefined> {
      const all = await serialized(readAll);
      return all[sessionKey(origin, username)]?.token;
    },

    async session(origin: string, username: string): Promise<Session | undefined> {
      const all = await serialized(readAll);
      const entry = all[sessionKey(origin, username)];
      if (entry === undefined) return undefined;
      const keyBytes = decodeBase64(entry.keys);
      if (keyBytes === undefined) return undefined;
      const keys = await importUserKeys(keyBytes);
      return keys === undefined ? undefined : { token: entry.token, userId: entry.userId, keys };
    },

    async isPassword(origin: string, username: string, password: string): Promise<boolean> {
      const all = await serialized(readAll);
      const entry = all[sessionKey(origin, username)];
      if (entry === undefined) return false;
      const saltBytes = decodeBase64(entry.salt);
      const wrappedBytes = decodeBase64(entry.wrappedKeys);
      if (saltBytes === undefined || wrappedBytes === undefined) return false;
      const salt = await parseSalt(saltBytes);
      if (salt === undefined) return false;
      const { keyEncryptionKey } = await deriveLoginKeys(password, salt);
      return (await unwrapUserKeys(wrappedBytes, keyEncryptionKey)) !== undefined;
    },

    keep(entry: StoredSession): Promise<string | undefined> {
      return serialized(async () => {
        const all = await readAll();
        const key = sessionKey(entry.origin, entry.username);
        const replaced = all[key]?.token;
        await writeAll({ ...all, [key]: entry });
        return replaced;
      });
    },

    rewrap(origin: string, username: string, wrapped: WrappedKeys): Promise<void> {
      return serialized(async () => {
        const all = await readAll();
        const key = sessionKey(origin, username);
        const current = all[key];
        if (current === undefined) return;
        await writeAll({ ...all, [key]: { ...current, ...wrapped } });
      });
    },

    take(origin: string, username: string): Promise<string | undefined> {
      return serialized(async () => {
        const all = await readAll();
        const key = sessionKey(origin, username);
        const current = all[key];
        if (current === undefined) return undefined;
        const { [key]: removed, ...rest } = all;
        void removed;
        await writeAll(rest);
        return current.token;
      });
    },
  };
}

function parseStoredSession(value: unknown): StoredSession | undefined {
  if (!hasExactStrings(value, storedFields)) return undefined;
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

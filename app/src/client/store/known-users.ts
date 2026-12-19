// TOFU public-key pinning per (serverOrigin, userId), refusing key changes for a known User ID (E11).
import {
  parseEncryptionKey,
  parseSigningKey,
  type EncryptionPublicKey,
  type SigningPublicKey,
} from "@jukpo/core/user-keys";
import type { CommentAuthor } from "../../bridge";
import type { SqlDriver, SqlRow } from "../ports";
import { bytesCol, nullableStringCol, numberCol, stringCol } from "./schema";

export type KnownUser = {
  serverOrigin: string;
  userId: string;
  username: string;
  displayName: string;
  signingKey: SigningPublicKey;
  encryptionKey: EncryptionPublicKey;
  pinnedAt: number;
};

export type PinKnownUserInput = {
  serverOrigin: string;
  userId: string;
  username: string;
  /** Left out where only a membership log names the User, so it keeps a Display name `GET /people` gave. */
  displayName?: string;
  signingKey: SigningPublicKey;
  encryptionKey: EncryptionPublicKey;
  now?: number;
};

/**
 * Names a comment's or Version's author from a row's `username` and `display_name` columns, which callers read from
 * `known_users`, `accounts`, and `space_members` in that order of preference.
 */
export function namedAuthor(userId: string, row: SqlRow): CommentAuthor {
  const username = nullableStringCol(row, "username");
  const displayName = nullableStringCol(row, "display_name") ?? username ?? formerMember(userId).displayName;
  return { userId, username, displayName };
}

/** An author this Device never knew, such as a Member removed before it synced. */
export function formerMember(userId: string): CommentAuthor {
  return { userId, username: null, displayName: "Former member" };
}

export type PinResult = { ok: true; user: KnownUser } | { ok: false; reason: "key-mismatch" };

export type KnownUsersStore = {
  pin(input: PinKnownUserInput): Promise<PinResult>;
  get(serverOrigin: string, userId: string): Promise<KnownUser | undefined>;
  listByServer(serverOrigin: string): Promise<KnownUser[]>;
};

export function createKnownUsersStore(driver: SqlDriver): KnownUsersStore {
  return {
    async pin(input) {
      const now = input.now ?? Date.now();
      return driver.transaction(async (tx) => {
        const rows = await tx.query(
          `select server_origin, user_id, username, display_name, signing_key, encryption_key, pinned_at
           from known_users where server_origin = ? and user_id = ?`,
          [input.serverOrigin, input.userId],
        );
        const existing = rows[0] ? toKnownUser(rows[0]) : undefined;
        if (existing) {
          if (
            !bytesEqual(existing.signingKey, input.signingKey) ||
            !bytesEqual(existing.encryptionKey, input.encryptionKey)
          ) {
            return { ok: false, reason: "key-mismatch" };
          }
          const displayName = input.displayName ?? existing.displayName;
          await tx.execute(
            `update known_users set username = ?, display_name = ? where server_origin = ? and user_id = ?`,
            [input.username, displayName, input.serverOrigin, input.userId],
          );
          return { ok: true, user: { ...existing, username: input.username, displayName } };
        }

        await tx.execute(
          `insert into known_users (server_origin, user_id, username, display_name, signing_key,
                                    encryption_key, pinned_at)
           values (?, ?, ?, ?, ?, ?, ?)`,
          [
            input.serverOrigin,
            input.userId,
            input.username,
            input.displayName ?? "",
            input.signingKey,
            input.encryptionKey,
            now,
          ],
        );
        return {
          ok: true,
          user: {
            serverOrigin: input.serverOrigin,
            userId: input.userId,
            username: input.username,
            displayName: input.displayName ?? "",
            signingKey: input.signingKey,
            encryptionKey: input.encryptionKey,
            pinnedAt: now,
          },
        };
      });
    },

    async get(serverOrigin, userId) {
      const rows = await driver.query(
        `select server_origin, user_id, username, display_name, signing_key, encryption_key, pinned_at
         from known_users where server_origin = ? and user_id = ?`,
        [serverOrigin, userId],
      );
      return rows[0] ? toKnownUser(rows[0]) : undefined;
    },

    async listByServer(serverOrigin) {
      const rows = await driver.query(
        `select server_origin, user_id, username, display_name, signing_key, encryption_key, pinned_at
         from known_users where server_origin = ? order by username asc`,
        [serverOrigin],
      );
      return rows.map(toKnownUser);
    },
  };
}

function toKnownUser(row: SqlRow): KnownUser {
  const signingKey = parseSigningKey(bytesCol(row, "signing_key"));
  const encryptionKey = parseEncryptionKey(bytesCol(row, "encryption_key"));
  if (!signingKey || !encryptionKey) {
    throw new Error(`Corrupt pinned keys stored for user ${stringCol(row, "user_id")}.`);
  }
  return {
    serverOrigin: stringCol(row, "server_origin"),
    userId: stringCol(row, "user_id"),
    username: stringCol(row, "username"),
    displayName: stringCol(row, "display_name"),
    signingKey,
    encryptionKey,
    pinnedAt: numberCol(row, "pinned_at"),
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

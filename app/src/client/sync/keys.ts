// Replays and verifies a Space's membership log with TOFU key pinning (E11) to derive SpaceKeys and a RecordReader.
import type { SpaceKey, UserKeys } from "@jukpo/core";
import {
  applyEntry,
  openKeys,
  readEntry,
  writersOf,
  type AppliedEntry,
  type KnownUserKeys,
  type MemberUser,
  type Membership,
  type NumberedMembershipEntry,
} from "@jukpo/core/membership";
import type { RecordReader } from "@jukpo/core/record";
import type { Store } from "../store";

export type SpaceKeyState = {
  membership: Membership;
  keys: Map<number, SpaceKey>;
  currentKey: SpaceKey;
  reader: RecordReader;
};

export type SyncAccountContext = {
  accountId: string;
  serverOrigin: string;
  userId: string;
  username: string;
  token: string;
  keys: UserKeys;
};

/**
 * Verifies incoming membership entries against existing stored membership, signatures, and TOFU pins BEFORE persisting
 * them to `store.membership` or pinning the Users they newly introduce in `store.knownUsers` (E11).
 */
export async function verifyAndAppendMembership(
  store: Store,
  account: SyncAccountContext,
  spaceId: string,
  incoming: readonly NumberedMembershipEntry[],
): Promise<boolean> {
  if (incoming.length === 0) return true;

  const pinned = await loadPinnedKeys(store, account);
  const stored = await store.membership.list(spaceId);
  const existingNumbers = new Set(stored.map((item) => item.number));
  // Storage replays by number, so an entry numbered below one already held could never be replayed.
  let lastNumber = Math.max(0, ...existingNumbers);

  let membership: Membership | undefined;
  for (const item of stored) {
    const parsed = await readEntry(item.entry, item.signature);
    if (!parsed) return false;
    const applied = await applyEntry(spaceId, membership, parsed, (userId) => pinned.get(userId));
    if (!applied.ok) return false;
    membership = applied.membership;
  }

  const toAppend: { number: number; entry: Uint8Array; signature: Uint8Array }[] = [];
  const toPin: MemberUser[] = [];

  for (const entry of incoming) {
    if (existingNumbers.has(entry.number)) continue;
    if (entry.number <= lastNumber) return false;
    lastNumber = entry.number;
    const { newcomer } = entry;
    const unpinned = newcomer !== null && !pinned.has(newcomer.id) ? newcomer : undefined;
    const lookup = (userId: string): KnownUserKeys | undefined =>
      pinned.get(userId) ?? (userId === unpinned?.id ? unpinned : undefined);

    const applied = await applyEntry(spaceId, membership, entry, lookup);
    if (!applied.ok) return false;
    membership = applied.membership;
    if (unpinned) {
      pinned.set(unpinned.id, { signing: unpinned.signing, encryption: unpinned.encryption });
      toPin.push(unpinned);
    }
    toAppend.push({ number: entry.number, entry: entry.bytes, signature: entry.signature });
  }

  // Persist pins only after signature + chain verification succeeded.
  for (const user of toPin) {
    const res = await store.knownUsers.pin({
      serverOrigin: account.serverOrigin,
      userId: user.id,
      username: user.username,
      displayName: user.username,
      signingKey: user.signing,
      encryptionKey: user.encryption,
    });
    if (!res.ok) return false;
  }

  if (toAppend.length > 0) {
    await store.membership.append(spaceId, toAppend);
  }
  return true;
}

/** Replays stored membership entries for `spaceId` and unwraps SpaceKeys for `account`. */
export async function loadSpaceKeys(
  store: Store,
  account: SyncAccountContext,
  spaceId: string,
): Promise<SpaceKeyState | undefined> {
  const stored = await store.membership.list(spaceId);
  if (stored.length === 0) return undefined;

  const pinned = await loadPinnedKeys(store, account);
  const log: AppliedEntry[] = [];

  for (const item of stored) {
    const parsed = await readEntry(item.entry, item.signature);
    if (!parsed) return undefined;
    const applied = await applyEntry(spaceId, log.at(-1)?.membership, parsed, (userId) => pinned.get(userId));
    if (!applied.ok) return undefined;
    log.push(applied);
  }

  const membership = log.at(-1)?.membership;
  if (!membership) return undefined;
  const keys = await openKeys(spaceId, log, { id: account.userId, keys: account.keys });
  const currentKey = keys.get(membership.key);
  if (!currentKey) return undefined;

  const reader: RecordReader = {
    space: spaceId,
    key: (number) => keys.get(number),
    writer: writersOf(log),
  };

  return { membership, keys, currentKey, reader };
}

async function loadPinnedKeys(store: Store, account: SyncAccountContext): Promise<Map<string, KnownUserKeys>> {
  const knownList = await store.knownUsers.listByServer(account.serverOrigin);
  const pinned = new Map<string, KnownUserKeys>(
    knownList.map((u) => [u.userId, { signing: u.signingKey, encryption: u.encryptionKey }]),
  );
  // Pre-seed the local Account's own authentic keys so they can never be spoofed.
  pinned.set(account.userId, {
    signing: account.keys.signing.publicKey,
    encryption: account.keys.encryption.publicKey,
  });
  return pinned;
}

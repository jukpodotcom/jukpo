// Replays and verifies a Space's membership log with TOFU key pinning (E11) to derive SpaceKeys, a RecordReader, and
// the roster the store keeps for member lists and roles.
import type { ParsedPersonKeys, SpaceKey, UserKeys } from "@jukpo/core";
import {
  applyEntry,
  openKeys,
  readEntry,
  membersOf,
  type AppliedMembership,
  type KnownUserKeys,
  type MemberUser,
  type Membership,
  type NumberedAppliedEntry,
  type NumberedMembershipEntry,
  type UnverifiedMembershipEntry,
} from "@jukpo/core/membership";
import type { RecordReader } from "@jukpo/core/record";
import type { KnownUser, Store } from "../store";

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
 * them to `store.membership` or pinning the Owners of Spaces they open in `store.knownUsers` (E11).
 */
export async function verifyAndAppendMembership(
  store: Store,
  account: SyncAccountContext,
  spaceId: string,
  incoming: readonly NumberedMembershipEntry[],
): Promise<boolean> {
  if (incoming.length === 0) return true;

  const trust = await trustFor(store, account);
  const stored = await replayStored(store, spaceId, trust);
  if (!stored) return false;
  const existingNumbers = new Set(stored.map((applied) => applied.number));
  // Storage replays by number, so an entry numbered below one already held could never be replayed.
  let lastNumber = stored.at(-1)?.number ?? 0;
  let membership = stored.at(-1)?.membership;

  const toAppend: { number: number; entry: Uint8Array; signature: Uint8Array }[] = [];
  const toPin: MemberUser[] = [];

  for (const entry of incoming) {
    if (existingNumbers.has(entry.number)) continue;
    if (entry.number <= lastNumber) return false;
    lastNumber = entry.number;
    const { change } = entry;
    const opener = change.type === "open" && !trust.pinned.has(change.owner.id) ? change.owner : undefined;
    const applied = await applyTrusted(spaceId, membership, entry, trust);
    if (!applied.ok) return false;
    membership = applied.membership;
    if (opener) toPin.push(opener);
    toAppend.push({ number: entry.number, entry: entry.bytes, signature: entry.signature });
  }

  // Persist pins only after signature + chain verification succeeded. A log knows no Display name, so it keeps one
  // `GET /people` gave.
  for (const user of toPin) {
    const res = await store.knownUsers.pin({
      serverOrigin: account.serverOrigin,
      userId: user.id,
      username: user.username,
      signingKey: user.signing,
      encryptionKey: user.encryption,
    });
    if (!res.ok) return false;
  }

  if (toAppend.length > 0 && membership !== undefined) {
    await store.membership.append(spaceId, toAppend);
    await store.members.replace(spaceId, membership.owner, membership.members, lastNumber);
  }
  return true;
}

/**
 * Replays the Space's stored log into the roster and local roles, as for a second Account on this Device that holds a
 * Space whose log the first already stored. Undefined when the log is missing or no longer verifies.
 */
export async function syncStoredRoster(
  store: Store,
  account: SyncAccountContext,
  spaceId: string,
): Promise<Membership | undefined> {
  const last = (await replayStored(store, spaceId, await trustFor(store, account)))?.at(-1);
  if (last === undefined) return undefined;
  await store.members.replace(spaceId, last.membership.owner, last.membership.members, last.number);
  return last.membership;
}

/** Whether `keys` match the signed-in Account's own authentic public keys. */
export function matchesAccountKeys(account: SyncAccountContext, keys: ParsedPersonKeys): boolean {
  const own = account.keys;
  return bytesEqual(own.signing.publicKey, keys.signing) && bytesEqual(own.encryption.publicKey, keys.encryption);
}

/**
 * Whether this Device pinned exactly `member`'s keys, or they are the Account's own (E11). A key rotation keeps only
 * Members this holds for, so the new key never reaches keys a Server could have swapped in.
 */
export function isPinnedMemberKeys(
  knownByUserId: ReadonlyMap<string, KnownUser>,
  ownAccount: SyncAccountContext,
  member: MemberUser,
): boolean {
  if (member.id === ownAccount.userId) return matchesAccountKeys(ownAccount, member);
  const known = knownByUserId.get(member.id);
  return (
    known !== undefined &&
    bytesEqual(known.signingKey, member.signing) &&
    bytesEqual(known.encryptionKey, member.encryption)
  );
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

/**
 * Replays stored membership entries for `spaceId` and unwraps SpaceKeys for `account`. Its reader judges only records
 * numbered at or below `readTo`, or within a page whose entries were just appended, since only those have every entry
 * below them stored.
 */
export async function loadSpaceKeys(
  store: Store,
  account: SyncAccountContext,
  spaceId: string,
): Promise<SpaceKeyState | undefined> {
  const stored = await replayStored(store, spaceId, await trustFor(store, account));
  const membership = stored?.at(-1)?.membership;
  if (!stored || !membership) return undefined;
  const keys = await openKeys(spaceId, stored, { id: account.userId, keys: account.keys });
  const currentKey = keys.get(membership.key);
  if (!currentKey) return undefined;

  const reader: RecordReader = {
    space: spaceId,
    key: (number) => keys.get(number),
    member: membersOf(stored),
  };

  return { membership, keys, currentKey, reader };
}

/**
 * Keys a Device trusts while replaying one Space: an opening Owner against Server-wide pins, and a granted User against
 * the keys this Space named them with before and the Device's own User. A grant is vouched for only by its Space's
 * Owner, so grants never become pins and no other Space's pins can change whether this Space replays.
 */
type Trust = { pinned: ReadonlyMap<string, KnownUserKeys>; own: string; named: Map<string, KnownUserKeys> };

async function applyTrusted(
  spaceId: string,
  membership: Membership | undefined,
  entry: UnverifiedMembershipEntry,
  trust: Trust,
): Promise<AppliedMembership> {
  const { newcomer, change } = entry;
  const lookup = (userId: string): KnownUserKeys | undefined => {
    const vouched = change.type === "grant" && userId !== trust.own ? trust.named : trust.pinned;
    return vouched.get(userId) ?? (userId === newcomer?.id ? newcomer : undefined);
  };
  const applied = await applyEntry(spaceId, membership, entry, lookup);
  if (applied.ok && newcomer) {
    trust.named.set(newcomer.id, { signing: newcomer.signing, encryption: newcomer.encryption });
  }
  return applied;
}

async function replayStored(store: Store, spaceId: string, trust: Trust): Promise<NumberedAppliedEntry[] | undefined> {
  const log: NumberedAppliedEntry[] = [];
  for (const item of await store.membership.list(spaceId)) {
    const parsed = await readEntry(item.entry, item.signature);
    if (!parsed) return undefined;
    const applied = await applyTrusted(spaceId, log.at(-1)?.membership, parsed, trust);
    if (!applied.ok) return undefined;
    log.push({ ...applied, number: item.number });
  }
  return log;
}

async function trustFor(store: Store, account: SyncAccountContext): Promise<Trust> {
  const knownList = await store.knownUsers.listByServer(account.serverOrigin);
  const pinned = new Map<string, KnownUserKeys>(
    knownList.map((u) => [u.userId, { signing: u.signingKey, encryption: u.encryptionKey }]),
  );
  // Pre-seed the local Account's own authentic keys so they can never be spoofed.
  pinned.set(account.userId, {
    signing: account.keys.signing.publicKey,
    encryption: account.keys.encryption.publicKey,
  });
  return { pinned, own: account.userId, named: new Map() };
}

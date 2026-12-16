// Changes to who is in a Space, as its Owner's Device makes them: the people directory it pins keys from (E11), the
// plans that turn wanted changes and Server losses into log entries (M5 to M16, M22), and sending those entries.
import { decodeBase64, type RefusalCode } from "@jukpo/core";
import {
  applyEntry,
  entryToWire,
  writeEntry,
  type MemberUser,
  type Membership,
  type MembershipChange,
  type WireMembershipEntry,
} from "@jukpo/core/membership";
import { parseEncryptionKey, parseSigningKey } from "@jukpo/core/user-keys";
import type { MemberChange, ShareablePerson } from "../../bridge";
import type { KnownUser, Store } from "../store";
import type { SyncHttp } from "./http";
import { isPinnedMemberKeys, loadSpaceKeys, type SyncAccountContext } from "./keys";
import { pullSpace, type PullOptions } from "./puller";

export type LaterChange = Exclude<MembershipChange, { type: "open" }>;

/** The Server's people directory as this Device trusts it: only Users whose keys match their pins. */
export type People =
  | { state: "deleted"; until: string }
  | {
      state: "user";
      /** Enabled Users besides the Account's own, as a share picker offers them. */
      shareable: ShareablePerson[];
      /** The Users a grant can name, by username, with their pinned keys. */
      grantable: ReadonlyMap<string, MemberUser>;
      /** Users whose keys differ from what this Device pinned for them, so it never names them (E11). */
      mismatchedIds: ReadonlySet<string>;
    };

export type MembershipFailure = { ok: false; refusal?: RefusalCode; status: number };

/** Refusals after which the Owner's Device refreshes the log and directory and plans its changes again (M9, M22). */
const rebased: readonly (RefusalCode | undefined)[] = ["outdated", "unknown-user"];
const maxAttempts = 4;

/** Reads `GET /people`, pinning every User's keys on first sight and their current Display name (E11, M11). */
export async function syncPeople(
  store: Store,
  http: Pick<SyncHttp, "getPeople">,
  account: SyncAccountContext,
): Promise<People | undefined> {
  const res = await http.getPeople(account.serverOrigin, account.token);
  if (!res.ok) return undefined;
  if (res.data.state === "deleted") return { state: "deleted", until: res.data.until };
  const shareable: ShareablePerson[] = [];
  const grantable = new Map<string, MemberUser>();
  const mismatchedIds = new Set<string>();
  for (const person of res.data.users) {
    const signingBytes = decodeBase64(person.signingKey);
    const encryptionBytes = decodeBase64(person.encryptionKey);
    const signing = signingBytes && parseSigningKey(signingBytes);
    const encryption = encryptionBytes && parseEncryptionKey(encryptionBytes);
    if (!signing || !encryption) {
      mismatchedIds.add(person.id);
      continue;
    }
    const user: MemberUser = { id: person.id, username: person.username, signing, encryption };
    const own = person.id === account.userId;
    if (own && !isPinnedMemberKeys(new Map(), account, user)) {
      mismatchedIds.add(person.id);
      continue;
    }
    const pinned = await store.knownUsers.pin({
      serverOrigin: account.serverOrigin,
      userId: person.id,
      username: person.username,
      displayName: person.displayName,
      signingKey: signing,
      encryptionKey: encryption,
    });
    if (!pinned.ok) {
      mismatchedIds.add(person.id);
      continue;
    }
    if (own || person.disabled) continue;
    grantable.set(person.username, user);
    shareable.push({ id: person.id, username: person.username, displayName: person.displayName });
  }
  return { state: "user", shareable, grantable, mismatchedIds };
}

/**
 * The entries an Owner's Device owes on sync: the removal of each Member the Server let out, as they left or were
 * deleted, and the key rotation after a hand-over (M13, M16). Any rotation also removes Members whose keys this Device
 * does not hold, so the new key reaches only keys it trusts (E11).
 */
export function planAutoRekey(
  membership: Membership,
  ownerUserId: string,
  serverMemberIds: ReadonlySet<string>,
  isKnown: (member: MemberUser) => boolean,
): LaterChange[] {
  if (membership.owner.id !== ownerUserId) return [];
  const letOut = membership.members.filter((member) => !serverMemberIds.has(member.id));
  if (letOut.length === 0 && !membership.rekeyOwed) return [];
  const removed = membership.members.filter((member) => !serverMemberIds.has(member.id) || !isKnown(member));
  if (removed.length === 0) return [{ type: "rekey" }];
  return removed.map((member) => ({ type: "remove", user: member.id }));
}

/**
 * Turns the Owner's wanted changes into log entries on top of `membership`: removals first (with everyone the Server
 * let out, and Members of unknown keys whenever the key rotates), then role changes, then grants. A grant naming
 * someone the directory lacks, or whose keys this Device does not hold, is left out and reported missing (M22, E11).
 */
export function planMemberChanges(
  membership: Membership,
  wanted: readonly MemberChange[],
  context: {
    peopleByUsername: ReadonlyMap<string, MemberUser>;
    serverMemberIds: ReadonlySet<string>;
    isKnown: (member: MemberUser) => boolean;
  },
): { changes: LaterChange[]; missing: string[] } {
  const { peopleByUsername, serverMemberIds, isKnown } = context;
  const removing = new Set(wanted.flatMap((change) => (change.kind === "remove" ? [change.username] : [])));
  const leaving = membership.members.filter(
    (member) => removing.has(member.username) || !serverMemberIds.has(member.id),
  );
  const rotates = leaving.length > 0 || membership.rekeyOwed;
  const removed = membership.members.filter((member) => leaving.includes(member) || (rotates && !isKnown(member)));
  const changes: LaterChange[] = removed.map((member) => ({ type: "remove", user: member.id }));
  if (membership.rekeyOwed && changes.length === 0) changes.push({ type: "rekey" });

  const staying = membership.members.filter((member) => !removed.includes(member));
  const recast = new Set<string>();
  const grants: LaterChange[] = [];
  const missing: string[] = [];
  for (const change of wanted) {
    if (change.kind === "remove" || change.username === membership.owner.username) continue;
    const member = staying.find((candidate) => candidate.username === change.username);
    if (member !== undefined) {
      if (member.role !== change.role && !recast.has(member.id)) {
        recast.add(member.id);
        changes.push({ type: "role", user: member.id, role: change.role });
      }
      continue;
    }
    if (change.kind === "role" || removed.some((gone) => gone.username === change.username)) continue;
    const user = peopleByUsername.get(change.username);
    if (user === undefined || !isKnown(user)) {
      missing.push(change.username);
      continue;
    }
    if (grants.some((grant) => grant.type === "grant" && grant.member.id === user.id)) continue;
    grants.push({ type: "grant", member: user, role: change.role });
  }
  return { changes: [...changes, ...grants], missing };
}

/** Signs `changes` in order on top of the Space's stored log and sends them as one batch (M9). */
export async function writeAndPostMembership(
  store: Store,
  http: Pick<SyncHttp, "postMembership">,
  account: SyncAccountContext,
  spaceId: string,
  changes: readonly LaterChange[],
): Promise<{ ok: true; numbers: number[] } | MembershipFailure> {
  const keyState = await loadSpaceKeys(store, account, spaceId);
  if (keyState === undefined) return { ok: false, status: 409 };
  let { membership, currentKey } = keyState;
  const wire: WireMembershipEntry[] = [];
  for (const change of changes) {
    const written = await writeEntry(membership, change, account.keys, currentKey);
    const newcomer = written.entry.newcomer;
    const applied = await applyEntry(spaceId, membership, written.entry, (id) =>
      id === newcomer?.id ? newcomer : undefined,
    );
    if (!applied.ok) return { ok: false, status: 409 };
    membership = applied.membership;
    currentKey = written.key;
    wire.push(entryToWire(written.entry));
  }
  const res = await http.postMembership(account.serverOrigin, account.token, spaceId, wire);
  return res.ok ? { ok: true, numbers: res.data.numbers } : failureOf(res);
}

/**
 * As the Space's Owner, applies `wanted`, rebasing onto the refreshed log and directory when the Server refuses a stale
 * batch or a User it no longer has, and answers which usernames no grant could name (M9, M22).
 */
export async function updateMembers(
  store: Store,
  http: SyncHttp,
  account: SyncAccountContext,
  spaceId: string,
  wanted: readonly MemberChange[],
  pullOptions: PullOptions = {},
): Promise<{ ok: true; missing: string[] } | MembershipFailure | { ok: false; reason: "not-owner" }> {
  const missing = new Set<string>();
  let failure: MembershipFailure = { ok: false, status: 409, refusal: "outdated" };
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const pulled = await pullSpace(store, http, account, spaceId, pullOptions);
    if (!pulled.ok) return failureOf(pulled);
    const people = await syncPeople(store, http, account);
    const listed = await http.listSpaces(account.serverOrigin, account.token);
    if (people === undefined || !listed.ok) return listed.ok ? { ok: false, status: 0 } : failureOf(listed);
    if (people.state === "deleted") return { ok: false, status: 403, refusal: "deleted" };
    const remote = listed.data.spaces.find((space) => space.id === spaceId);
    const membership = (await loadSpaceKeys(store, account, spaceId))?.membership;
    if (remote === undefined) return { ok: false, status: 403, refusal: "not-a-member" };
    if (membership?.owner.id !== account.userId) return { ok: false, reason: "not-owner" };

    const isKnown = await pinnedKeysOf(store, account);
    const plan = planMemberChanges(membership, wanted, {
      peopleByUsername: people.grantable,
      serverMemberIds: new Set(remote.members),
      isKnown,
    });
    for (const username of plan.missing) missing.add(username);
    if (plan.changes.length === 0) return { ok: true, missing: [...missing] };
    const posted = await writeAndPostMembership(store, http, account, spaceId, plan.changes);
    if (posted.ok) {
      await pullSpace(store, http, account, spaceId, pullOptions);
      return { ok: true, missing: [...missing] };
    }
    if (!rebased.includes(posted.refusal)) return posted;
    failure = posted;
  }
  return failure;
}

/** As the Space's Owner, hands it to the Member named `toUsername`, which takes the Owner out at once (M16). */
export async function handOverSpace(
  store: Store,
  http: SyncHttp,
  account: SyncAccountContext,
  spaceId: string,
  toUsername: string,
  pullOptions: PullOptions = {},
): Promise<{ ok: true } | MembershipFailure | { ok: false; reason: "not-owner" | "not-a-member" }> {
  let failure: MembershipFailure = { ok: false, status: 409, refusal: "outdated" };
  for (let attempt = 0; attempt < 2; attempt++) {
    const pulled = await pullSpace(store, http, account, spaceId, pullOptions);
    if (!pulled.ok) return failureOf(pulled);
    const membership = (await loadSpaceKeys(store, account, spaceId))?.membership;
    if (membership?.owner.id !== account.userId) return { ok: false, reason: "not-owner" };
    const target = membership.members.find((member) => member.username === toUsername);
    if (target === undefined) return { ok: false, reason: "not-a-member" };
    const posted = await writeAndPostMembership(store, http, account, spaceId, [{ type: "hand-over", to: target.id }]);
    if (posted.ok) return { ok: true };
    if (posted.refusal !== "outdated") return posted;
    failure = posted;
  }
  return failure;
}

/** Whether this Device holds exactly a Member's keys, judged against its pins (E11). */
export async function pinnedKeysOf(
  store: Store,
  account: SyncAccountContext,
): Promise<(member: MemberUser) => boolean> {
  const known = await store.knownUsers.listByServer(account.serverOrigin);
  const byUserId = new Map<string, KnownUser>(known.map((user) => [user.userId, user]));
  return (member) => isPinnedMemberKeys(byUserId, account, member);
}

function failureOf(res: { status: number; refusal?: RefusalCode }): MembershipFailure {
  return { ok: false, status: res.status, ...(res.refusal ? { refusal: res.refusal } : {}) };
}

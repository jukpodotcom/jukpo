// Owns the Space membership log: its signed byte format, the rules that decide who may append which change, and the
// Space keys and record authors a verified log admits. Every App replays it to identical state, and the Server checks
// each entry it accepts by the same rules.
import sodium from "libsodium-wrappers-sumo";
import { concat, decodeBase64, decodeUtf8, encodeBase64, encodeUtf8 } from "./bytes";
import { hasExactKeys, isPlainObject, isUsername, isUuid } from "./protocol";
import {
  isKeyNumber,
  isSpaceKeyWrap,
  newSpaceKey,
  openPreviousKey,
  sealPreviousKey,
  sealedPreviousKeyLength,
  unwrapSpaceKey,
  wrapSpaceKey,
  wrappedSpaceKeyLength,
  type SpaceKey,
} from "./space-keys";
import {
  parseEncryptionKey,
  parseSigningKey,
  type EncryptionPublicKey,
  type SigningPublicKey,
  type UserKeys,
} from "./user-keys";

export type MemberRole = "editor" | "reader";

/** A User named in a membership entry with verified public signing and encryption keys. */
export type MemberUser = {
  id: string;
  username: string;
  signing: SigningPublicKey;
  encryption: EncryptionPublicKey;
};

/** A Member other than the Owner; the Owner is stored apart so a Space has exactly one. */
export type Member = MemberUser & { role: MemberRole };

/** Expected public keys for a User ID, supplied by the Server's user table or the trust a Device holds for a Space. */
export type KnownUserKeys = {
  signing: SigningPublicKey;
  encryption: EncryptionPublicKey;
};

export type KnownKeys = (userId: string) => KnownUserKeys | undefined;

/** A membership log change, signed by the Owner except `open` (by its new Owner) and `take-over` (by the successor). */
export type MembershipChange =
  | { type: "open"; owner: MemberUser }
  | { type: "grant"; member: MemberUser; role: MemberRole }
  | { type: "role"; user: string; role: MemberRole }
  | { type: "remove"; user: string }
  | { type: "hand-over"; to: string }
  | { type: "rekey" }
  | { type: "take-over" };

/** Space key material carried by a membership entry, wrapped per recipient User ID. */
export type EntryKey = {
  number: number;
  wrapped: ReadonlyMap<string, Uint8Array>;
  previous: Uint8Array | null;
};

export type MembershipEntry = {
  space: string;
  previous: string | null;
  change: MembershipChange;
  successor: string | null;
  key: EntryKey | null;
};

const unverifiedBrand = Symbol("unverifiedMembershipEntry");
const verifiedBrand = Symbol("verifiedMembershipEntry");

/** Parsed membership entry whose fields match its raw bytes, before signature and policy verification. */
export type UnverifiedMembershipEntry = MembershipEntry & {
  readonly [unverifiedBrand]: true;
  /** The User this entry adds (its opening Owner or a granted Member), whose keys `knownKeys` must confirm. */
  newcomer: MemberUser | null;
  bytes: Uint8Array;
  signature: Uint8Array;
  hash: string;
};

/** Membership entry whose signature, key pinning, and change rules have been verified by `applyEntry`. */
export type VerifiedMembershipEntry = UnverifiedMembershipEntry & {
  readonly [verifiedBrand]: true;
};

export type NumberedMembershipEntry = UnverifiedMembershipEntry & { number: number };

/** Replayed Space membership state shared identically by the Server and every Device. */
export type Membership = {
  space: string;
  owner: MemberUser;
  /** Longest-standing first. */
  members: readonly Member[];
  /** The longest-standing Editor, else Reader, who may `take-over` from the Owner; null with no Members. */
  successor: string | null;
  /** The current Space key number. */
  key: number;
  head: string;
  /** A User who holds the current key has left without a rotation, so only a key rotation may come next. */
  rekeyOwed: boolean;
};

export type MembershipRefusal = "another-space" | "out-of-order" | "untrusted-user" | "bad-signature" | "not-allowed";

/** One step of a verified membership log: the entry, who signed it, and the membership it produced. */
export type AppliedEntry = { membership: Membership; entry: VerifiedMembershipEntry; signer: MemberUser };

export type AppliedMembership = ({ ok: true } & AppliedEntry) | { ok: false; reason: MembershipRefusal };

export type WireMembershipEntry = { entry: string; signature: string };
export type NumberedWireMembershipEntry = WireMembershipEntry & { number: number };

type Roster = { owner: MemberUser; members: readonly Member[] };

/** A change's rule: who must sign it, the roster it leads to (undefined when it does not fit), and its key. */
type Rule = {
  signer: MemberUser | undefined;
  roster: Roster | undefined;
  key: "keep" | "rotate" | { share: MemberUser };
};

/** The membership a change leads to, before its head and successor are known, and the key its entry must carry. */
type Next = Roster & {
  key: number;
  rekeyOwed: boolean;
  carries: { recipients: readonly MemberUser[]; sealed: number | null } | null;
};

type Transition = { signer: MemberUser | undefined; next: Next | undefined };

const format = 1;
const signatureLength = 64;
const membershipPrefix = encodeUtf8("jukpo membership\0");

const entryKeys = ["format", "space", "previous", "change", "successor", "key"] as const;
const userKeys = ["id", "username", "signing", "encryption"] as const;
const keyFields = ["number", "wrapped", "previous"] as const;

/** Creates and signs the opening membership entry for a new Space along with its initial SpaceKey (key 1). */
export async function writeOpenEntry(
  space: string,
  owner: { id: string; username: string; keys: UserKeys },
): Promise<{ entry: UnverifiedMembershipEntry; key: SpaceKey }> {
  const { id, username, keys } = owner;
  const user: MemberUser = { id, username, signing: keys.signing.publicKey, encryption: keys.encryption.publicKey };
  return write(space, undefined, { type: "open", owner: user }, keys.signing);
}

/**
 * Creates and signs the entry for `change` on top of `membership`, choosing the successor and wrapping or
 * rotating the Space key as the change requires. Returns the key current after the entry; throws a RangeError when
 * `keys` do not belong to the change's required signer or the change does not fit `membership`.
 */
export async function writeEntry(
  membership: Membership,
  change: Exclude<MembershipChange, { type: "open" }>,
  keys: UserKeys,
  currentKey: SpaceKey,
): Promise<{ entry: UnverifiedMembershipEntry; key: SpaceKey }> {
  return write(membership.space, { membership, key: currentKey }, change, keys.signing);
}

/**
 * Verifies an entry's Space, chain position, newcomer key pins, signature, and change rules against `membership`,
 * returning the next `Membership` and a `VerifiedMembershipEntry` that `openKeys` accepts.
 */
export async function applyEntry(
  space: string,
  membership: Membership | undefined,
  entry: UnverifiedMembershipEntry,
  knownKeys: KnownKeys,
): Promise<AppliedMembership> {
  if (entry.space !== space) return { ok: false, reason: "another-space" };
  if (entry.previous !== (membership?.head ?? null)) return { ok: false, reason: "out-of-order" };
  const transition = transitionOf(membership, entry.change);
  if (transition === undefined) return { ok: false, reason: "not-allowed" };
  if (entry.newcomer !== null && !isPinned(entry.newcomer, knownKeys)) return { ok: false, reason: "untrusted-user" };

  const { signer, next } = transition;
  if (signer === undefined) return { ok: false, reason: "not-allowed" };
  await sodium.ready;
  if (!sodium.crypto_sign_verify_detached(entry.signature, signedPayload(entry.bytes), signer.signing)) {
    return { ok: false, reason: "bad-signature" };
  }
  if (next === undefined || entry.successor !== successorOf(next.members)) return { ok: false, reason: "not-allowed" };
  if (!(await carriesKey(space, entry.key, next, signer))) return { ok: false, reason: "not-allowed" };

  const { owner, members, key, rekeyOwed } = next;
  return {
    ok: true,
    membership: { space, owner, members, successor: entry.successor, key, head: entry.hash, rekeyOwed },
    entry: { ...entry, [verifiedBrand]: true },
    signer,
  };
}

/**
 * Opens every Space key `me` can hold from a verified log: keys wrapped to `me` by each entry's signer, then each
 * older key sealed under a key already held.
 */
export async function openKeys(
  space: string,
  log: readonly AppliedEntry[],
  me: { id: string; keys: UserKeys },
): Promise<Map<number, SpaceKey>> {
  const keys = new Map<number, SpaceKey>();
  const sealed = new Map<number, Uint8Array>();
  for (const { entry, signer } of log) {
    if (entry.key === null) continue;
    const { number, wrapped, previous } = entry.key;
    if (previous !== null) sealed.set(number - 1, previous);
    const mine = wrapped.get(me.id);
    const key = mine && (await unwrapSpaceKey(mine, { space, number }, me.keys, signer.signing));
    if (key) keys.set(number, key);
  }
  const newest = [...keys.keys()].reduce((top, number) => Math.max(top, number), 0);
  for (let number = newest - 1; number >= 1; number--) {
    const under = keys.get(number + 1);
    const seal = sealed.get(number);
    if (keys.has(number) || under === undefined || seal === undefined) continue;
    const key = await openPreviousKey(seal, { space, number }, under);
    if (key) keys.set(number, key);
  }
  return keys;
}

/** A verified entry at the position the Server numbered it in the Space log, which it shares with records. */
export type NumberedAppliedEntry = AppliedEntry & { number: number };

/**
 * Looks up, in a verified log ordered by number, the signing key that verifies `author`'s record numbered `number`
 * under Space key `key`: defined only when, as of the last entry numbered below the record, `key` was current and
 * `author` was Owner or Editor. So no record numbered after a removal, demotion, hand-over, or rotation counts.
 */
export function writersOf(
  log: readonly NumberedAppliedEntry[],
): (author: string, key: number, number: number) => SigningPublicKey | undefined {
  return (author, key, number) => {
    const membership = log[lastBelow(log, number)]?.membership;
    if (membership?.key !== key) return undefined;
    if (membership.owner.id === author) return membership.owner.signing;
    const member = membership.members.find((candidate) => candidate.id === author);
    return member?.role === "editor" ? member.signing : undefined;
  };
}

/** The index of the last entry numbered below `number`, or -1 when there is none. */
function lastBelow(log: readonly NumberedAppliedEntry[], number: number): number {
  let [low, high] = [0, log.length];
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((log[middle]?.number ?? number) < number) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** Encodes a membership entry's raw bytes and signature to wire JSON. */
export function entryToWire(entry: UnverifiedMembershipEntry): WireMembershipEntry {
  return { entry: encodeBase64(entry.bytes), signature: encodeBase64(entry.signature) };
}

/** Encodes a numbered membership entry to wire JSON. */
export function numberedEntryToWire(entry: NumberedMembershipEntry): NumberedWireMembershipEntry {
  return { ...entryToWire(entry), number: entry.number };
}

/** Parses canonical membership entry bytes and signature; callers must verify the result through `applyEntry`. */
export async function readEntry(
  bytes: Uint8Array,
  signature: Uint8Array,
): Promise<UnverifiedMembershipEntry | undefined> {
  if (signature.length !== signatureLength) return undefined;
  const text = decodeUtf8(bytes);
  if (text === undefined) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return undefined;
  }
  const entry = parseEntryBody(body);
  // Only the canonical encoding parses, so one logical entry has exactly one hash.
  if (entry === undefined || JSON.stringify(entryToJson(entry)) !== text) return undefined;
  await sodium.ready;
  const newcomer = newcomerOf(entry.change);
  return { [unverifiedBrand]: true, ...entry, newcomer, bytes, signature, hash: hashOf(bytes, signature) };
}

/** Parses a wire membership entry from JSON; returns undefined on unknown keys or invalid fields. */
export async function parseEntry(json: unknown): Promise<UnverifiedMembershipEntry | undefined> {
  if (!hasExactKeys(json, ["entry", "signature"])) return undefined;
  return parseWirePair(json);
}

/** Parses a numbered wire membership entry from JSON; returns undefined on unknown keys or invalid fields. */
export async function parseNumberedEntry(json: unknown): Promise<NumberedMembershipEntry | undefined> {
  if (!hasExactKeys(json, ["entry", "signature", "number"])) return undefined;
  const number: unknown = Reflect.get(json, "number");
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0) return undefined;
  const entry = await parseWirePair(json);
  return entry ? { ...entry, number } : undefined;
}

/** The change rules for every change after a Space's opening entry. */
function ruleOf(membership: Membership, change: Exclude<MembershipChange, { type: "open" }>): Rule {
  const { owner, members, successor } = membership;
  const find = (id: string | null) => members.find((member) => member.id === id);
  const without = (id: string) => members.filter((member) => member.id !== id);
  const promote = (newOwner: Member | undefined): Roster | undefined =>
    newOwner === undefined ? undefined : { owner: userOf(newOwner), members: without(newOwner.id) };
  switch (change.type) {
    case "grant": {
      const fresh = change.member.id !== owner.id && find(change.member.id) === undefined;
      const admitted = [...members, { ...change.member, role: change.role }];
      const roster = fresh ? { owner, members: admitted } : undefined;
      return { signer: owner, roster, key: { share: change.member } };
    }
    case "role": {
      const role = find(change.user)?.role;
      const recast = members.map((member) => (member.id === change.user ? { ...member, role: change.role } : member));
      return {
        signer: owner,
        roster: role && role !== change.role ? { owner, members: recast } : undefined,
        key: "keep",
      };
    }
    case "remove": {
      const roster = find(change.user) === undefined ? undefined : { owner, members: without(change.user) };
      return { signer: owner, roster, key: "rotate" };
    }
    case "hand-over":
      return { signer: owner, roster: promote(find(change.to)), key: "keep" };
    case "rekey":
      return { signer: owner, roster: { owner, members }, key: "rotate" };
    case "take-over": {
      const newOwner = find(successor);
      return { signer: newOwner && userOf(newOwner), roster: promote(newOwner), key: "rotate" };
    }
  }
}

/**
 * Applies the change rules to `membership`, or to an empty log when undefined. Returns undefined for a change that
 * cannot appear at this point in the log, and `next: undefined` for one that does not fit the current state.
 */
function transitionOf(membership: Membership | undefined, change: MembershipChange): Transition | undefined {
  if (membership === undefined) {
    if (change.type !== "open") return undefined;
    const { owner } = change;
    const carries = { recipients: [owner], sealed: null };
    return { signer: owner, next: { owner, members: [], key: 1, rekeyOwed: false, carries } };
  }
  if (change.type === "open") return undefined;

  const { signer, roster, key } = ruleOf(membership, change);
  const rotates = key === "rotate";
  if (roster === undefined || (membership.rekeyOwed && !rotates)) return { signer, next: undefined };
  const holders = [roster.owner, ...roster.members];
  const holderIds = new Set(holders.map((holder) => holder.id));
  const departed = [membership.owner, ...membership.members].some((user) => !holderIds.has(user.id));
  let carries: Next["carries"] = null;
  if (rotates) carries = { recipients: holders, sealed: membership.key };
  else if (key !== "keep") carries = { recipients: [key.share], sealed: null };
  const number = rotates ? membership.key + 1 : membership.key;
  return { signer, next: { ...roster, key: number, rekeyOwed: !rotates && departed, carries } };
}

/** Builds and signs the entry for `change`, wrapping, sharing, or rotating `prior.key` as its rule requires. */
async function write(
  space: string,
  prior: { membership: Membership; key: SpaceKey } | undefined,
  change: MembershipChange,
  signing: UserKeys["signing"],
): Promise<{ entry: UnverifiedMembershipEntry; key: SpaceKey }> {
  const transition = transitionOf(prior?.membership, change);
  const signer = transition?.signer;
  const next = transition?.next;
  if (next === undefined) throw new RangeError(`This membership does not allow a ${change.type} change`);
  if (signer === undefined || !bytesEqual(signer.signing, signing.publicKey)) {
    throw new RangeError(`These keys cannot sign a ${change.type} change`);
  }

  const { carries } = next;
  const key = prior !== undefined && next.key === prior.membership.key ? prior.key : await newSpaceKey();
  const wrapped = new Map<string, Uint8Array>();
  for (const user of carries?.recipients ?? []) {
    wrapped.set(user.id, await wrapSpaceKey(key, { space, number: next.key }, user.encryption, signing));
  }
  const sealed = carries?.sealed ?? null;
  const previous = prior && sealed !== null ? await sealPreviousKey(prior.key, { space, number: sealed }, key) : null;
  const entry: MembershipEntry = {
    space,
    previous: prior?.membership.head ?? null,
    change,
    successor: successorOf(next.members),
    key: carries && { number: next.key, wrapped, previous },
  };
  return { entry: await signEntry(entry, signing), key };
}

/** The longest-standing Editor, or else the longest-standing Reader. */
function successorOf(members: readonly Member[]): string | null {
  return (members.find((member) => member.role === "editor") ?? members[0])?.id ?? null;
}

/** Whether `key` matches what `next` must carry, with every recipient's wrap signed by `signer` for them. */
async function carriesKey(space: string, key: EntryKey | null, next: Next, signer: MemberUser): Promise<boolean> {
  if (next.carries === null || key === null) return next.carries === key;
  const { recipients, sealed } = next.carries;
  const name = { space, number: next.key };
  if (key.number !== next.key || (key.previous === null) !== (sealed === null)) return false;
  if (key.wrapped.size !== recipients.length) return false;
  for (const user of recipients) {
    const wrap = key.wrapped.get(user.id);
    if (wrap === undefined || !(await isSpaceKeyWrap(wrap, name, user.encryption, signer.signing))) return false;
  }
  return true;
}

function isPinned(user: MemberUser, knownKeys: KnownKeys): boolean {
  const pinned = knownKeys(user.id);
  return (
    pinned !== undefined && bytesEqual(pinned.signing, user.signing) && bytesEqual(pinned.encryption, user.encryption)
  );
}

function newcomerOf(change: MembershipChange): MemberUser | null {
  if (change.type === "open") return change.owner;
  return change.type === "grant" ? change.member : null;
}

function userOf({ id, username, signing, encryption }: MemberUser): MemberUser {
  return { id, username, signing, encryption };
}

async function parseWirePair(json: object): Promise<UnverifiedMembershipEntry | undefined> {
  const entryRaw: unknown = Reflect.get(json, "entry");
  const signatureRaw: unknown = Reflect.get(json, "signature");
  const bytes = typeof entryRaw === "string" ? decodeBase64(entryRaw) : undefined;
  const signature = typeof signatureRaw === "string" ? decodeBase64(signatureRaw) : undefined;
  return bytes && signature ? readEntry(bytes, signature) : undefined;
}

/** Signs `entry` and reads it back from its own bytes, so a writer can only produce what a reader parses. */
async function signEntry(entry: MembershipEntry, signing: UserKeys["signing"]): Promise<UnverifiedMembershipEntry> {
  await sodium.ready;
  const bytes = encodeUtf8(JSON.stringify(entryToJson(entry)));
  const signature = sodium.crypto_sign_detached(signedPayload(bytes), signing.privateKey);
  const signed = await readEntry(bytes, signature);
  if (signed === undefined) throw new RangeError("Invalid membership entry");
  return signed;
}

function signedPayload(bytes: Uint8Array): Uint8Array {
  return concat(membershipPrefix, bytes);
}

function hashOf(bytes: Uint8Array, signature: Uint8Array): string {
  return sodium.to_hex(sodium.crypto_generichash(32, concat(bytes, signature), null));
}

/** The one canonical encoding of an entry, with recipients sorted by User ID; `readEntry` refuses any other. */
function entryToJson({ space, previous, change, successor, key }: MembershipEntry): object {
  return {
    format,
    space,
    previous,
    change: changeToJson(change),
    successor,
    key:
      key === null
        ? null
        : {
            number: key.number,
            wrapped: Object.fromEntries(
              [...key.wrapped]
                .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                .map(([userId, wrapped]) => [userId, encodeBase64(wrapped)]),
            ),
            previous: key.previous === null ? null : encodeBase64(key.previous),
          },
  };
}

/** Writes only each change's own fields in a fixed order, so a caller's extra or reordered fields never get signed. */
function changeToJson(change: MembershipChange): object {
  switch (change.type) {
    case "open":
      return { type: change.type, owner: userToJson(change.owner) };
    case "grant":
      return { type: change.type, member: userToJson(change.member), role: change.role };
    case "role":
      return { type: change.type, user: change.user, role: change.role };
    case "remove":
      return { type: change.type, user: change.user };
    case "hand-over":
      return { type: change.type, to: change.to };
    case "rekey":
    case "take-over":
      return { type: change.type };
  }
}

function userToJson({ id, username, signing, encryption }: MemberUser): object {
  return { id, username, signing: encodeBase64(signing), encryption: encodeBase64(encryption) };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function parseEntryBody(json: unknown): MembershipEntry | undefined {
  if (!hasExactKeys(json, entryKeys)) return undefined;
  if (Reflect.get(json, "format") !== format) return undefined;
  const space: unknown = Reflect.get(json, "space");
  const previous: unknown = Reflect.get(json, "previous");
  const successor: unknown = Reflect.get(json, "successor");
  if (!isUuid(space)) return undefined;
  if (previous !== null && (typeof previous !== "string" || !/^[\da-f]{64}$/.test(previous))) return undefined;
  if (successor !== null && !isUuid(successor)) return undefined;
  const change = parseChange(Reflect.get(json, "change"));
  const key = parseKey(Reflect.get(json, "key"));
  if (change === undefined || key === undefined) return undefined;
  return { space, previous, change, successor, key };
}

function parseChange(json: unknown): MembershipChange | undefined {
  if (!isPlainObject(json)) return undefined;
  const type: unknown = Reflect.get(json, "type");
  const field = (name: string): unknown => Reflect.get(json, name);
  const fields = (...names: string[]) => hasExactKeys(json, ["type", ...names]);
  switch (type) {
    case "open": {
      const owner = parseUser(field("owner"));
      return fields("owner") && owner ? { type, owner } : undefined;
    }
    case "grant": {
      const member = parseUser(field("member"));
      const role = parseRole(field("role"));
      return fields("member", "role") && member && role ? { type, member, role } : undefined;
    }
    case "role": {
      const user = field("user");
      const role = parseRole(field("role"));
      return fields("user", "role") && isUuid(user) && role ? { type, user, role } : undefined;
    }
    case "remove": {
      const user = field("user");
      return fields("user") && isUuid(user) ? { type, user } : undefined;
    }
    case "hand-over": {
      const to = field("to");
      return fields("to") && isUuid(to) ? { type, to } : undefined;
    }
    case "rekey":
    case "take-over":
      return fields() ? { type } : undefined;
    default:
      return undefined;
  }
}

function parseRole(json: unknown): MemberRole | undefined {
  return json === "editor" || json === "reader" ? json : undefined;
}

function parseUser(json: unknown): MemberUser | undefined {
  if (!hasExactKeys(json, userKeys)) return undefined;
  const id: unknown = Reflect.get(json, "id");
  const username: unknown = Reflect.get(json, "username");
  const signingRaw: unknown = Reflect.get(json, "signing");
  const encryptionRaw: unknown = Reflect.get(json, "encryption");
  const signingBytes = typeof signingRaw === "string" ? decodeBase64(signingRaw) : undefined;
  const encryptionBytes = typeof encryptionRaw === "string" ? decodeBase64(encryptionRaw) : undefined;
  const signing = signingBytes ? parseSigningKey(signingBytes) : undefined;
  const encryption = encryptionBytes ? parseEncryptionKey(encryptionBytes) : undefined;
  if (!isUuid(id) || typeof username !== "string" || !isUsername(username) || !signing || !encryption) return undefined;
  return { id, username, signing, encryption };
}

function parseKey(json: unknown): EntryKey | null | undefined {
  if (json === null) return null;
  if (!hasExactKeys(json, keyFields)) return undefined;
  const number: unknown = Reflect.get(json, "number");
  const wrappedRaw: unknown = Reflect.get(json, "wrapped");
  const previousRaw: unknown = Reflect.get(json, "previous");
  if (typeof number !== "number" || !isKeyNumber(number)) return undefined;
  if (!isPlainObject(wrappedRaw)) return undefined;
  const wrapped = new Map<string, Uint8Array>();
  for (const [id, text] of Object.entries(wrappedRaw)) {
    const bytes = typeof text === "string" ? decodeBase64(text) : undefined;
    if (!isUuid(id) || bytes === undefined || bytes.length !== wrappedSpaceKeyLength) return undefined;
    wrapped.set(id, bytes);
  }
  const previous =
    previousRaw === null ? null : typeof previousRaw === "string" ? decodeBase64(previousRaw) : undefined;
  if (previous === undefined || (previous !== null && previous.length !== sealedPreviousKeyLength)) return undefined;
  return { number, wrapped, previous };
}

// Signed Space membership log entries (`open` in Slice 2), signature verification, key unwrapping, and wire codecs.
import sodium from "libsodium-wrappers-sumo";
import { concat, decodeBase64, decodeUtf8, encodeBase64, encodeUtf8 } from "./bytes";
import { hasExactKeys, isUsername, isUuid } from "./protocol";
import { isKeyNumber, newSpaceKey, unwrapSpaceKey, wrapSpaceKey, type SpaceKey } from "./space-keys";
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

export type Member = MemberUser & { role: MemberRole };

/** Membership log mutation; Slice 2 supports the opening entry and Slice 4 extends this union. */
export type MembershipChange = { type: "open"; owner: MemberUser };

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

/** Signed membership entry with its exact signed UTF-8 JSON bytes, Ed25519 signature, and BLAKE2b-256 hex hash. */
export type SignedMembershipEntry = MembershipEntry & {
  bytes: Uint8Array;
  signature: Uint8Array;
  hash: string;
};

export type NumberedMembershipEntry = SignedMembershipEntry & { number: number };

/** Replayed Space membership state shared identically by the Server and every Device. */
export type Membership = {
  space: string;
  madeBy: MemberUser;
  owner: MemberUser;
  members: readonly Member[];
  successor: string | null;
  key: number;
  rekey: boolean;
  head: string;
};

export type MembershipRefusal = "another-space" | "out-of-order" | "bad-signature" | "not-allowed";

export type AppliedMembership =
  { ok: true; membership: Membership; signer: MemberUser } | { ok: false; reason: MembershipRefusal };

export type WireMembershipEntry = { entry: string; signature: string };
export type NumberedWireMembershipEntry = WireMembershipEntry & { number: number };

const format = 1;
const signatureLength = 64;
const membershipPrefix = encodeUtf8("jukpo membership\0");

const entryKeys = ["format", "space", "previous", "change", "successor", "key"] as const;
const openChangeKeys = ["type", "owner"] as const;
const userKeys = ["id", "username", "signing", "encryption"] as const;
const keyFields = ["number", "wrapped", "previous"] as const;

/** Whether `userId` may write records in the Space (Owner or Editor). */
export function canWrite(membership: Membership, userId: string): boolean {
  return (
    membership.owner.id === userId || membership.members.some(({ id, role }) => id === userId && role === "editor")
  );
}

/** Creates and signs the opening membership entry for a new Space along with its initial SpaceKey (key 1). */
export async function writeOpenEntry(
  space: string,
  owner: { id: string; username: string; keys: UserKeys },
): Promise<{ entry: SignedMembershipEntry; key: SpaceKey }> {
  if (!isUuid(space)) throw new RangeError(`Invalid Space id: ${space}`);
  if (!isUuid(owner.id)) throw new RangeError(`Invalid User id: ${owner.id}`);
  if (!isUsername(owner.username)) throw new RangeError(`Invalid username: ${owner.username}`);

  const key = await newSpaceKey();
  const wrapped = await wrapSpaceKey(key, { space, number: 1 }, owner.keys.encryption.publicKey, owner.keys.signing);
  const ownerUser: MemberUser = {
    id: owner.id,
    username: owner.username,
    signing: owner.keys.signing.publicKey,
    encryption: owner.keys.encryption.publicKey,
  };
  const entry: MembershipEntry = {
    space,
    previous: null,
    change: { type: "open", owner: ownerUser },
    successor: null,
    key: { number: 1, wrapped: new Map([[owner.id, wrapped]]), previous: null },
  };
  return { entry: await signEntry(entry, owner.keys.signing), key };
}

/** Validates and applies a signed membership entry onto `membership` (or undefined before the opening entry). */
export async function applyEntry(
  space: string,
  membership: Membership | undefined,
  entry: SignedMembershipEntry,
): Promise<AppliedMembership> {
  if (entry.space !== space) return { ok: false, reason: "another-space" };
  if (entry.previous !== (membership?.head ?? null)) return { ok: false, reason: "out-of-order" };
  if (membership !== undefined) return { ok: false, reason: "not-allowed" };

  if (entry.signature.length !== signatureLength) return { ok: false, reason: "bad-signature" };
  const parsed = parseEntryBytes(entry.bytes);
  if (parsed === undefined || !entriesEqual(parsed, entry)) return { ok: false, reason: "bad-signature" };
  await sodium.ready;
  if (hashOf(entry.bytes, entry.signature) !== entry.hash) return { ok: false, reason: "bad-signature" };

  const owner = parsed.change.owner;
  if (!sodium.crypto_sign_verify_detached(entry.signature, signedPayload(entry.bytes), owner.signing)) {
    return { ok: false, reason: "bad-signature" };
  }

  if (
    parsed.successor !== null ||
    parsed.key === null ||
    parsed.key.number !== 1 ||
    parsed.key.previous !== null ||
    parsed.key.wrapped.size !== 1 ||
    !parsed.key.wrapped.has(owner.id)
  ) {
    return { ok: false, reason: "not-allowed" };
  }

  const next: Membership = {
    space,
    madeBy: owner,
    owner,
    members: [],
    successor: null,
    key: 1,
    rekey: false,
    head: entry.hash,
  };
  return { ok: true, membership: next, signer: owner };
}

/** Unwraps Space keys addressed to `me` from verified membership entries; rejects wraps with bad signatures. */
export async function openEntryKeys(
  space: string,
  entries: readonly { entry: SignedMembershipEntry; signer: MemberUser }[],
  me: { id: string; keys: UserKeys },
): Promise<Map<number, SpaceKey>> {
  const keys = new Map<number, SpaceKey>();
  for (const { entry, signer } of entries) {
    const wrapped = entry.key?.wrapped.get(me.id);
    if (entry.key === null || wrapped === undefined) continue;
    const unwrapped = await unwrapSpaceKey(wrapped, { space, number: entry.key.number }, me.keys, signer.signing);
    if (unwrapped !== undefined) keys.set(entry.key.number, unwrapped);
  }
  return keys;
}

/** Serializes a signed membership entry to JSON synchronously. */
export function entryToWire(entry: SignedMembershipEntry): WireMembershipEntry {
  return { entry: encodeBase64(entry.bytes), signature: encodeBase64(entry.signature) };
}

/** Serializes a numbered membership entry to JSON synchronously. */
export function numberedEntryToWire(entry: NumberedMembershipEntry): NumberedWireMembershipEntry {
  return { ...entryToWire(entry), number: entry.number };
}

/** Parses and validates raw membership entry bytes and signature; verifying the signature happens in `applyEntry`. */
export async function readEntry(bytes: Uint8Array, signature: Uint8Array): Promise<SignedMembershipEntry | undefined> {
  if (signature.length !== signatureLength) return undefined;
  const entry = parseEntryBytes(bytes);
  if (entry === undefined) return undefined;
  await sodium.ready;
  return { ...entry, bytes, signature, hash: hashOf(bytes, signature) };
}

/** Parses a wire membership entry from JSON; returns undefined on unknown keys or invalid fields. */
export async function parseEntry(json: unknown): Promise<SignedMembershipEntry | undefined> {
  if (!hasExactKeys(json, ["entry", "signature"])) return undefined;
  const entryRaw: unknown = Reflect.get(json, "entry");
  const signatureRaw: unknown = Reflect.get(json, "signature");
  const bytes = typeof entryRaw === "string" ? decodeBase64(entryRaw) : undefined;
  const signature = typeof signatureRaw === "string" ? decodeBase64(signatureRaw) : undefined;
  return bytes && signature ? readEntry(bytes, signature) : undefined;
}

/** Parses a numbered wire membership entry from JSON; returns undefined on unknown keys or invalid fields. */
export async function parseNumberedEntry(json: unknown): Promise<NumberedMembershipEntry | undefined> {
  if (!hasExactKeys(json, ["entry", "signature", "number"])) return undefined;
  const entryRaw: unknown = Reflect.get(json, "entry");
  const signatureRaw: unknown = Reflect.get(json, "signature");
  const number: unknown = Reflect.get(json, "number");
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0) return undefined;
  const bytes = typeof entryRaw === "string" ? decodeBase64(entryRaw) : undefined;
  const signature = typeof signatureRaw === "string" ? decodeBase64(signatureRaw) : undefined;
  const entry = bytes && signature ? await readEntry(bytes, signature) : undefined;
  return entry ? { ...entry, number } : undefined;
}

async function signEntry(entry: MembershipEntry, signing: UserKeys["signing"]): Promise<SignedMembershipEntry> {
  await sodium.ready;
  const bytes = encodeUtf8(JSON.stringify(entryToJson(entry)));
  const signature = sodium.crypto_sign_detached(signedPayload(bytes), signing.privateKey);
  return { ...entry, bytes, signature, hash: hashOf(bytes, signature) };
}

function signedPayload(bytes: Uint8Array): Uint8Array {
  return concat(membershipPrefix, bytes);
}

function hashOf(bytes: Uint8Array, signature: Uint8Array): string {
  return sodium.to_hex(sodium.crypto_generichash(32, concat(bytes, signature), null));
}

function entryToJson({ space, previous, change, successor, key }: MembershipEntry): object {
  const { id, username, signing, encryption } = change.owner;
  return {
    format,
    space,
    previous,
    change: {
      type: change.type,
      owner: { id, username, signing: encodeBase64(signing), encryption: encodeBase64(encryption) },
    },
    successor,
    key:
      key === null
        ? null
        : {
            number: key.number,
            wrapped: Object.fromEntries([...key.wrapped].map(([userId, wrapped]) => [userId, encodeBase64(wrapped)])),
            previous: key.previous === null ? null : encodeBase64(key.previous),
          },
  };
}

function parseEntryBytes(bytes: Uint8Array): MembershipEntry | undefined {
  const text = decodeUtf8(bytes);
  if (text === undefined) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return undefined;
  }
  return parseEntryBody(body);
}

function entriesEqual(a: MembershipEntry, b: MembershipEntry): boolean {
  if (a.space !== b.space || a.previous !== b.previous || a.successor !== b.successor) return false;
  if (
    a.change.type !== b.change.type ||
    a.change.owner.id !== b.change.owner.id ||
    a.change.owner.username !== b.change.owner.username ||
    !bytesEqual(a.change.owner.signing, b.change.owner.signing) ||
    !bytesEqual(a.change.owner.encryption, b.change.owner.encryption)
  ) {
    return false;
  }
  if (a.key === null || b.key === null) return a.key === b.key;
  if (a.key.number !== b.key.number || a.key.wrapped.size !== b.key.wrapped.size) return false;
  if (a.key.previous === null || b.key.previous === null) {
    if (a.key.previous !== b.key.previous) return false;
  } else if (!bytesEqual(a.key.previous, b.key.previous)) {
    return false;
  }
  for (const [id, wrapped] of a.key.wrapped) {
    const other = b.key.wrapped.get(id);
    if (other === undefined || !bytesEqual(wrapped, other)) return false;
  }
  return true;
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
  if (!hasExactKeys(json, openChangeKeys) || Reflect.get(json, "type") !== "open") return undefined;
  const owner = parseUser(Reflect.get(json, "owner"));
  return owner === undefined ? undefined : { type: "open", owner };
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
  if (typeof wrappedRaw !== "object" || wrappedRaw === null || Array.isArray(wrappedRaw)) return undefined;
  const proto = Object.getPrototypeOf(wrappedRaw);
  if (proto !== Object.prototype && proto !== null) return undefined;
  const wrapped = new Map<string, Uint8Array>();
  for (const [id, text] of Object.entries(wrappedRaw)) {
    const bytes = typeof text === "string" ? decodeBase64(text) : undefined;
    if (!isUuid(id) || bytes === undefined) return undefined;
    wrapped.set(id, bytes);
  }
  const previous =
    previousRaw === null ? null : typeof previousRaw === "string" ? decodeBase64(previousRaw) : undefined;
  return previous === undefined ? undefined : { number, wrapped, previous };
}

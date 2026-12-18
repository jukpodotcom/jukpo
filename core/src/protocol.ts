// Wire protocol version, strict boundary parsers, and Server HTTP contracts.
import { decodeBase64 } from "./bytes";
import type { NumberedWireMembershipEntry } from "./membership";
import type { WirePageItem } from "./record";
import { parseEncryptionKey, parseSigningKey, type EncryptionPublicKey, type SigningPublicKey } from "./user-keys";

export const PROTOCOL_VERSION = 2;
export const PROTOCOL_HEADER = "Jukpo-Protocol";

/** U1: 2 to 32 lowercase ASCII letters, digits, `-`, or `_`, starting with a letter. */
export const isUsername = (text: string): boolean => /^[a-z][a-z0-9_-]{1,31}$/.test(text);

/** I3: Invite token path segment made of URL-safe base64 characters. */
export const isInviteToken = (text: string): boolean => /^[A-Za-z0-9_-]{1,128}$/.test(text);

/** Lowercase UUID v4 identifier used for Spaces, Notes, Records, Users, and Attachments. */
export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(value);

const fields = <const Field extends string>(...names: Field[]) => names;
type Body<Fields extends readonly string[]> = Record<Fields[number], string>;

const newUserFields = fields(
  "username",
  "displayName",
  "salt",
  "proof",
  "wrappedKeys",
  "recoveryProof",
  "recoveryWrappedKeys",
  "encryptionKey",
  "signingKey",
);

const setupFields = fields("setupCode", "serverName", ...newUserFields);
const setupCodeFields = fields("setupCode");
const loginFields = fields("username", "proof");
const recoveryFields = fields("username", "recoveryProof");
const resetFields = fields("username", "recoveryProof", "proof", "wrappedKeys");
const joinFields = fields("token", ...newUserFields);
const unlockFields = fields("proof");
const passwordFields = fields("proof", "newProof", "wrappedKeys");
const recoveryKeyFields = fields("proof", "recoveryProof", "recoveryWrappedKeys");
const displayNameFields = fields("displayName");
const serverNameFields = fields("name");

export type NewUserBody = Body<typeof newUserFields>;
export type SetupBody = Body<typeof setupFields>;
export type SetupCodeBody = Body<typeof setupCodeFields>;
export type LoginBody = Body<typeof loginFields>;
export type RecoveryBody = Body<typeof recoveryFields>;
export type ResetBody = Body<typeof resetFields>;
export type JoinBody = Body<typeof joinFields>;
export type UnlockBody = Body<typeof unlockFields>;
export type PasswordBody = Body<typeof passwordFields>;
export type RecoveryKeyBody = Body<typeof recoveryKeyFields>;
export type DisplayNameBody = Body<typeof displayNameFields>;
export type ServerNameBody = Body<typeof serverNameFields>;

export const parseSetupBody = (json: unknown): SetupBody | undefined =>
  hasExactStrings(json, setupFields) ? json : undefined;
export const parseSetupCodeBody = (json: unknown): SetupCodeBody | undefined =>
  hasExactStrings(json, setupCodeFields) ? json : undefined;
export const parseLoginBody = (json: unknown): LoginBody | undefined =>
  hasExactStrings(json, loginFields) ? json : undefined;
export const parseRecoveryBody = (json: unknown): RecoveryBody | undefined =>
  hasExactStrings(json, recoveryFields) ? json : undefined;
export const parseResetBody = (json: unknown): ResetBody | undefined =>
  hasExactStrings(json, resetFields) ? json : undefined;
export const parseJoinBody = (json: unknown): JoinBody | undefined =>
  hasExactStrings(json, joinFields) ? json : undefined;
export const parseUnlockBody = (json: unknown): UnlockBody | undefined =>
  hasExactStrings(json, unlockFields) ? json : undefined;
export const parsePasswordBody = (json: unknown): PasswordBody | undefined =>
  hasExactStrings(json, passwordFields) ? json : undefined;
export const parseRecoveryKeyBody = (json: unknown): RecoveryKeyBody | undefined =>
  hasExactStrings(json, recoveryKeyFields) ? json : undefined;
export const parseDisplayNameBody = (json: unknown): DisplayNameBody | undefined =>
  hasExactStrings(json, displayNameFields) ? json : undefined;
export const parseServerNameBody = (json: unknown): ServerNameBody | undefined =>
  hasExactStrings(json, serverNameFields) ? json : undefined;

/** The changes an Admin makes to another User, each at `POST /users/{username}/{change}` (A1). */
export const userChanges = ["make-admin", "remove-admin", "disable", "enable", "delete", "restore"] as const;
export type UserChange = (typeof userChanges)[number];

/** Validates that `json` is a plain object containing enumerable own string properties for exactly `expected` keys. */
export function hasExactStrings<Field extends string>(
  json: unknown,
  expected: readonly Field[],
): json is Record<Field, string> {
  // No text a body carries may hold NUL, which Postgres cannot store.
  const isText = (value: unknown) => typeof value === "string" && !value.includes("\u0000");
  return hasExactKeys(json, expected) && expected.every((field) => isText(Reflect.get(json, field)));
}

export type ServerAnswer = { state: "new" } | { state: "ready"; name: string };
export type SaltAnswer = { salt: string };

export type SessionAnswer = {
  token: string;
  userId: string;
  serverName: string;
  displayName: string;
  role: "admin" | "user";
};

export type LoginAnswer = SessionAnswer & { wrappedKeys: string };
export type RecoveryAnswer = { recoveryWrappedKeys: string };
export type UnlockAnswer = { wrappedKeys: string };
export type PersonAnswer = { username: string; displayName: string };

export type InviteAnswer = {
  state: "open" | "expired" | "used" | "revoked";
  serverName: string;
  invitedBy: PersonAnswer | null;
};

export type AvailabilityAnswer = { state: "free" } | { state: "taken" } | { state: "held"; until: string };
export type CreatedInviteAnswer = { token: string; expiresAt: string };

/** A Space the User is in: `members` are the Users the Server lets in now. */
export type SpaceSummary = { id: string; latest: number; members: string[] };

/** Why the Server no longer gives a User a Space they were in (D6). */
export const lostReasons = ["removed", "left", "handed-over", "deleted", "owner-deleted"] as const;
export type LostReason = (typeof lostReasons)[number];
export type LostSpace = { id: string; reason: LostReason };

export type SpacesAnswer = {
  serverName: string;
  history: string;
  spaces: SpaceSummary[];
  lost: LostSpace[];
  deletedUntil: string | null;
};

/** A User as share pickers and Admins see them, with the base64 public keys a grant names them by (U21, M7). */
export type PersonOnServer = PersonAnswer & {
  id: string;
  role: "admin" | "user";
  disabled: boolean;
  signingKey: string;
  encryptionKey: string;
};

/** An Invite an Admin can still hand out, with whoever made it (I8). */
export type OpenInvite = { token: string; expiresAt: string; createdBy: PersonAnswer };

/**
 * GET /people and every change answered with it. A deleted User learns only until when an Admin can undo it (A10);
 * anyone else gets the Users not deleted (only Admins see disabled ones), and Admins also the deleted ones (A15) and
 * the open Invites (I8).
 */
export type PeopleAnswer =
  | { state: "deleted"; until: string }
  | {
      state: "user";
      serverName: string;
      users: PersonOnServer[];
      deleted: (PersonAnswer & { until: string })[];
      invites: OpenInvite[];
    };

export type MembershipAnswer = { numbers: number[] };
export type PersonalAnswer = { space: string };
export type RecordsAnswer = { numbers: number[]; checkpoints: string[] };
export type PageAnswer = {
  items: WirePageItem[];
  entries: NumberedWireMembershipEntry[];
  latest: number;
};
export type SpaceEvent = { space: string; latest: number; members?: true };
export type AttachmentUploadAnswer = { number: number; at: number };
export type EraseAnswer = { number: number };

const protocolRefusalCodes = ["protocol-missing", "app-too-old", "server-too-old"] as const;

const refusalCodes = [
  ...protocolRefusalCodes,
  "bad-request",
  "wrong-setup-code",
  "unknown-user",
  "wrong-password",
  "wrong-key",
  "disabled",
  "too-many-tries",
  "logged-out",
  "deleted",
  "not-admin",
  "unknown-invite",
  "closed-invite",
  "username-unavailable",
  "not-a-member",
  "read-only",
  "old-key",
  "too-large",
  "outdated",
  "erased",
  "not-owner",
  "own-user",
] as const;

export type ProtocolRefusalCode = (typeof protocolRefusalCodes)[number];
export type RefusalCode = (typeof refusalCodes)[number];
export type Refusal = { error: RefusalCode; message: string; retryAfter?: number };

export function parseServerAnswer(json: unknown): ServerAnswer | undefined {
  if (hasExactStrings(json, ["state"]) && json.state === "new") return { state: "new" };
  if (hasExactStrings(json, ["state", "name"]) && json.state === "ready") return { state: "ready", name: json.name };
  return undefined;
}

export function parseSaltAnswer(json: unknown): SaltAnswer | undefined {
  return hasExactStrings(json, ["salt"]) ? { salt: json.salt } : undefined;
}

const sessionFields = fields("token", "userId", "serverName", "displayName", "role");

function parseSessionFields(json: Body<typeof sessionFields>): SessionAnswer | undefined {
  if (json.role !== "admin" && json.role !== "user") return undefined;
  return {
    token: json.token,
    userId: json.userId,
    serverName: json.serverName,
    displayName: json.displayName,
    role: json.role,
  };
}

export function parseSessionAnswer(json: unknown): SessionAnswer | undefined {
  return hasExactStrings(json, sessionFields) ? parseSessionFields(json) : undefined;
}

export function parseLoginAnswer(json: unknown): LoginAnswer | undefined {
  if (!hasExactStrings(json, [...sessionFields, "wrappedKeys"])) {
    return undefined;
  }
  const session = parseSessionFields(json);
  return session === undefined ? undefined : { ...session, wrappedKeys: json.wrappedKeys };
}

export function parseRecoveryAnswer(json: unknown): RecoveryAnswer | undefined {
  return hasExactStrings(json, ["recoveryWrappedKeys"]) ? { recoveryWrappedKeys: json.recoveryWrappedKeys } : undefined;
}

export function parseUnlockAnswer(json: unknown): UnlockAnswer | undefined {
  return hasExactStrings(json, ["wrappedKeys"]) ? { wrappedKeys: json.wrappedKeys } : undefined;
}

export function parseInviteAnswer(json: unknown): InviteAnswer | undefined {
  if (!hasExactKeys(json, ["state", "serverName", "invitedBy"])) return undefined;
  const state = Reflect.get(json, "state");
  const serverName = Reflect.get(json, "serverName");
  const invitedBy = Reflect.get(json, "invitedBy");
  if (state !== "open" && state !== "expired" && state !== "used" && state !== "revoked") return undefined;
  if (typeof serverName !== "string") return undefined;
  if (invitedBy === null) return { state, serverName, invitedBy: null };
  if (!hasExactStrings(invitedBy, ["username", "displayName"])) return undefined;
  return { state, serverName, invitedBy: { username: invitedBy.username, displayName: invitedBy.displayName } };
}

export function parseAvailabilityAnswer(json: unknown): AvailabilityAnswer | undefined {
  if (hasExactStrings(json, ["state"]) && (json.state === "free" || json.state === "taken")) {
    return { state: json.state };
  }
  if (hasExactStrings(json, ["state", "until"]) && json.state === "held") {
    return { state: "held", until: json.until };
  }
  return undefined;
}

export function parseCreatedInviteAnswer(json: unknown): CreatedInviteAnswer | undefined {
  return hasExactStrings(json, ["token", "expiresAt"]) ? { token: json.token, expiresAt: json.expiresAt } : undefined;
}

export function parseSpacesAnswer(json: unknown): SpacesAnswer | undefined {
  if (!hasExactKeys(json, ["serverName", "history", "spaces", "lost", "deletedUntil"])) return undefined;
  const serverName: unknown = Reflect.get(json, "serverName");
  const history: unknown = Reflect.get(json, "history");
  const spacesRaw: unknown = Reflect.get(json, "spaces");
  const lostRaw: unknown = Reflect.get(json, "lost");
  const deletedUntil: unknown = Reflect.get(json, "deletedUntil");
  if (typeof serverName !== "string" || !isUuid(history) || !Array.isArray(spacesRaw)) return undefined;
  if (deletedUntil !== null && typeof deletedUntil !== "string") return undefined;
  const lost = parseLostSpaces(lostRaw);
  if (lost === undefined) return undefined;
  const spaces: SpaceSummary[] = [];
  for (const item of spacesRaw) {
    if (!hasExactKeys(item, ["id", "latest", "members"])) return undefined;
    const id: unknown = Reflect.get(item, "id");
    const latest: unknown = Reflect.get(item, "latest");
    const membersRaw: unknown = Reflect.get(item, "members");
    if (
      !isUuid(id) ||
      typeof latest !== "number" ||
      !Number.isSafeInteger(latest) ||
      latest < 0 ||
      !Array.isArray(membersRaw)
    ) {
      return undefined;
    }
    const members: string[] = [];
    for (const member of membersRaw) {
      if (!isUuid(member)) return undefined;
      members.push(member);
    }
    spaces.push({ id, latest, members });
  }
  return { serverName, history, spaces, lost, deletedUntil };
}

function parseLostSpaces(json: unknown): LostSpace[] | undefined {
  if (!Array.isArray(json)) return undefined;
  const lost: LostSpace[] = [];
  for (const item of json) {
    if (!hasExactStrings(item, ["id", "reason"]) || !isUuid(item.id)) return undefined;
    const reason = lostReasons.find((known) => known === item.reason);
    if (reason === undefined) return undefined;
    lost.push({ id: item.id, reason });
  }
  return lost;
}

export function parsePeopleAnswer(json: unknown): PeopleAnswer | undefined {
  if (hasExactStrings(json, ["state", "until"]) && json.state === "deleted")
    return { state: "deleted", until: json.until };
  if (!hasExactKeys(json, ["state", "serverName", "users", "deleted", "invites"])) return undefined;
  const serverName: unknown = Reflect.get(json, "serverName");
  const usersRaw: unknown = Reflect.get(json, "users");
  const deletedRaw: unknown = Reflect.get(json, "deleted");
  const invites = parseOpenInvites(Reflect.get(json, "invites"));
  if (Reflect.get(json, "state") !== "user" || typeof serverName !== "string") return undefined;
  if (!Array.isArray(usersRaw) || !Array.isArray(deletedRaw) || invites === undefined) return undefined;
  const users: PersonOnServer[] = [];
  const personFields = ["id", "username", "displayName", "role", "disabled", "signingKey", "encryptionKey"];
  for (const item of usersRaw) {
    if (!hasExactKeys(item, personFields)) return undefined;
    const [id, username, displayName, role, disabled, signingKey, encryptionKey] = personFields.map((field) =>
      Reflect.get(item, field),
    );
    if (!isUuid(id) || typeof username !== "string" || typeof displayName !== "string") return undefined;
    if ((role !== "admin" && role !== "user") || typeof disabled !== "boolean") return undefined;
    if (typeof signingKey !== "string" || typeof encryptionKey !== "string") return undefined;
    if (parsePersonKeys({ signingKey, encryptionKey }) === undefined) return undefined;
    users.push({ id, username, displayName, role, disabled, signingKey, encryptionKey });
  }
  const deleted: (PersonAnswer & { until: string })[] = [];
  for (const item of deletedRaw) {
    if (!hasExactStrings(item, ["username", "displayName", "until"])) return undefined;
    deleted.push({ username: item.username, displayName: item.displayName, until: item.until });
  }
  return { state: "user", serverName, users, deleted, invites };
}

function parseOpenInvites(json: unknown): OpenInvite[] | undefined {
  if (!Array.isArray(json)) return undefined;
  const invites: OpenInvite[] = [];
  for (const item of json) {
    if (!hasExactKeys(item, ["token", "expiresAt", "createdBy"])) return undefined;
    const token: unknown = Reflect.get(item, "token");
    const expiresAt: unknown = Reflect.get(item, "expiresAt");
    const createdBy: unknown = Reflect.get(item, "createdBy");
    if (typeof token !== "string" || !isInviteToken(token) || typeof expiresAt !== "string") return undefined;
    if (!hasExactStrings(createdBy, ["username", "displayName"])) return undefined;
    invites.push({ token, expiresAt, createdBy: { username: createdBy.username, displayName: createdBy.displayName } });
  }
  return invites;
}

export type ParsedPersonKeys = {
  signing: SigningPublicKey;
  encryption: EncryptionPublicKey;
};

/** Decodes and validates a User's base64 signing and encryption public keys from `GET /people`. */
export function parsePersonKeys(
  person: Pick<PersonOnServer, "signingKey" | "encryptionKey">,
): ParsedPersonKeys | undefined {
  const signingBytes = decodeBase64(person.signingKey);
  const encryptionBytes = decodeBase64(person.encryptionKey);
  const signing = signingBytes !== undefined ? parseSigningKey(signingBytes) : undefined;
  const encryption = encryptionBytes !== undefined ? parseEncryptionKey(encryptionBytes) : undefined;
  return signing !== undefined && encryption !== undefined ? { signing, encryption } : undefined;
}

export function parseMembershipAnswer(json: unknown): MembershipAnswer | undefined {
  if (!hasExactKeys(json, ["numbers"])) return undefined;
  const numbers: unknown = Reflect.get(json, "numbers");
  if (!Array.isArray(numbers)) return undefined;
  const valid: number[] = [];
  for (const n of numbers) {
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0) return undefined;
    valid.push(n);
  }
  return { numbers: valid };
}

export function parsePersonalAnswer(json: unknown): PersonalAnswer | undefined {
  return hasExactStrings(json, ["space"]) && isUuid(json.space) ? { space: json.space } : undefined;
}

export function parseRecordsAnswer(json: unknown): RecordsAnswer | undefined {
  if (!hasExactKeys(json, ["numbers", "checkpoints"])) return undefined;
  const numbersRaw: unknown = Reflect.get(json, "numbers");
  const checkpointsRaw: unknown = Reflect.get(json, "checkpoints");
  if (!Array.isArray(numbersRaw) || !Array.isArray(checkpointsRaw)) return undefined;
  const numbers: number[] = [];
  for (const n of numbersRaw) {
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0) return undefined;
    numbers.push(n);
  }
  const checkpoints: string[] = [];
  for (const doc of checkpointsRaw) {
    if (typeof doc !== "string" || doc.length === 0) return undefined;
    checkpoints.push(doc);
  }
  return { numbers, checkpoints };
}

export function parseSpaceEvent(json: unknown): SpaceEvent | undefined {
  const hasMembers = hasExactKeys(json, ["space", "latest", "members"]);
  if (!hasMembers && !hasExactKeys(json, ["space", "latest"])) return undefined;
  const space: unknown = Reflect.get(json, "space");
  const latest: unknown = Reflect.get(json, "latest");
  if (!isUuid(space) || typeof latest !== "number" || !Number.isSafeInteger(latest) || latest < 0) return undefined;
  if (hasMembers) {
    if (Reflect.get(json, "members") !== true) return undefined;
    return { space, latest, members: true };
  }
  return { space, latest };
}

export function parseAttachmentUploadAnswer(json: unknown): AttachmentUploadAnswer | undefined {
  if (!hasExactKeys(json, ["number", "at"])) return undefined;
  const number: unknown = Reflect.get(json, "number");
  const at: unknown = Reflect.get(json, "at");
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0) return undefined;
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at < 0) return undefined;
  return { number, at };
}

export function parseEraseAnswer(json: unknown): EraseAnswer | undefined {
  if (!hasExactKeys(json, ["number"])) return undefined;
  const number: unknown = Reflect.get(json, "number");
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0) return undefined;
  return { number };
}

export function parseRefusal(json: unknown): Refusal | undefined {
  if (hasExactStrings(json, ["error", "message"]) && isRefusalCode(json.error)) {
    return { error: json.error, message: json.message };
  }
  if (!hasExactKeys(json, ["error", "message", "retryAfter"])) return undefined;
  const error = Reflect.get(json, "error");
  const message = Reflect.get(json, "message");
  const retryAfter = Reflect.get(json, "retryAfter");
  if (!isRefusalCode(error) || typeof message !== "string") return undefined;
  if (typeof retryAfter !== "number" || !Number.isFinite(retryAfter) || retryAfter < 0) return undefined;
  return { error, message, retryAfter };
}

function isRefusalCode(value: unknown): value is RefusalCode {
  return typeof value === "string" && refusalCodes.some((code) => code === value);
}

export function isPlainObject(json: unknown): json is object {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return false;
  const proto = Object.getPrototypeOf(json);
  return proto === Object.prototype || proto === null;
}

export function hasExactKeys(json: unknown, expected: readonly string[]): json is object {
  if (!isPlainObject(json)) return false;
  const unique = new Set(expected);
  if (unique.size !== expected.length || Object.keys(json).length !== unique.size) return false;
  return expected.every((field) => Object.prototype.propertyIsEnumerable.call(json, field));
}

// Wire protocol version, strict boundary parsers, and Slice 1 auth, setup, and invite contracts.

export const PROTOCOL_VERSION = 1;
export const PROTOCOL_HEADER = "Jukpo-Protocol";

/** U1: 2 to 32 lowercase ASCII letters, digits, `-`, or `_`, starting with a letter. */
export const isUsername = (text: string): boolean => /^[a-z][a-z0-9_-]{1,31}$/.test(text);

/** I3: Invite token path segment made of URL-safe base64 characters. */
export const isInviteToken = (text: string): boolean => /^[A-Za-z0-9_-]{1,128}$/.test(text);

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

export const setupFields = fields("setupCode", "serverName", ...newUserFields);
export const setupCodeFields = fields("setupCode");
export const loginFields = fields("username", "proof");
export const recoveryFields = fields("username", "recoveryProof");
export const resetFields = fields("username", "recoveryProof", "proof", "wrappedKeys");
export const joinFields = fields("token", ...newUserFields);
export const unlockFields = fields("proof");
export const passwordFields = fields("proof", "newProof", "wrappedKeys");
export const recoveryKeyFields = fields("proof", "recoveryProof", "recoveryWrappedKeys");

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

/** Validates that `json` is a plain object containing enumerable own string properties for exactly `expected` keys. */
export function hasExactStrings<Field extends string>(
  json: unknown,
  expected: readonly Field[],
): json is Record<Field, string> {
  if (!isPlainObject(json)) return false;
  const unique = new Set<string>(expected);
  if (unique.size !== expected.length) return false;
  if (Object.keys(json).length !== unique.size) return false;
  return expected.every(
    (field) => Object.prototype.propertyIsEnumerable.call(json, field) && typeof Reflect.get(json, field) === "string",
  );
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

export function parseSessionAnswer(json: unknown): SessionAnswer | undefined {
  if (!hasExactStrings(json, ["token", "userId", "serverName", "displayName", "role"])) return undefined;
  if (json.role !== "admin" && json.role !== "user") return undefined;
  return {
    token: json.token,
    userId: json.userId,
    serverName: json.serverName,
    displayName: json.displayName,
    role: json.role,
  };
}

export function parseLoginAnswer(json: unknown): LoginAnswer | undefined {
  if (!hasExactStrings(json, ["token", "userId", "serverName", "displayName", "role", "wrappedKeys"])) {
    return undefined;
  }
  if (json.role !== "admin" && json.role !== "user") return undefined;
  return {
    token: json.token,
    userId: json.userId,
    serverName: json.serverName,
    displayName: json.displayName,
    role: json.role,
    wrappedKeys: json.wrappedKeys,
  };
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

function isPlainObject(json: unknown): json is object {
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

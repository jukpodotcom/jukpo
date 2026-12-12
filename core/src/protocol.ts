// Wire protocol version, boundary parsers, and Slice 1 auth, setup, and invite request and response contracts.

export const PROTOCOL_VERSION = 1;
export const PROTOCOL_HEADER = "Jukpo-Protocol";

/** U1: 2 to 32 lowercase ASCII letters, digits, `-`, or `_`, starting with a letter. */
export const isUsername = (text: string): boolean => /^[a-z][a-z0-9_-]{1,31}$/.test(text);

/** I3: Invite token path segment made of URL-safe base64 characters. */
export const isInviteToken = (text: string): boolean => /^[A-Za-z0-9_-]{1,128}$/.test(text);

const fields = <const Field extends string>(...names: Field[]) => names;
type Body<Fields extends readonly string[]> = Record<Fields[number], string>;

export const newUserFields = fields(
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

/** Validates that `json` is a plain object containing own string properties for exactly `expected` keys. */
export function hasExactStrings<Field extends string>(
  json: unknown,
  expected: readonly Field[],
): json is Record<Field, string> {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return false;
  const proto = Object.getPrototypeOf(json);
  if (proto !== Object.prototype && proto !== null) return false;
  const keys = Object.keys(json);
  if (keys.length !== expected.length) return false;
  return expected.every(
    (field) => Object.prototype.hasOwnProperty.call(json, field) && typeof Reflect.get(json, field) === "string",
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

export type ProtocolRefusalCode = "protocol-missing" | "app-too-old" | "server-too-old";

export type RefusalCode =
  | ProtocolRefusalCode
  | "bad-request"
  | "wrong-setup-code"
  | "unknown-user"
  | "wrong-password"
  | "wrong-key"
  | "disabled"
  | "too-many-tries"
  | "logged-out"
  | "deleted"
  | "not-admin"
  | "unknown-invite"
  | "closed-invite"
  | "username-unavailable";

export type Refusal = { error: RefusalCode; message: string; retryAfter?: number };

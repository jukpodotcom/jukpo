// Typed Bridge contract shared by Desktop (Electron IPC), Mobile (Capacitor in-process), and Renderer UI.
import { hasExactKeys } from "@jukpo/core";
import { isServerOrigin } from "./client/server-address";

export type Role = "admin" | "user";

export type Person = {
  username: string;
  displayName: string;
};

export type Account = {
  serverAddress: string;
  serverName: string;
  username: string;
  displayName: string;
  role: Role;
};

export type Newcomer = {
  username: string;
  displayName: string;
  password: string;
  recoveryKey: readonly string[];
};

export type ServerSetup = {
  setupCode: string;
  serverName: string;
  admin: Newcomer;
};

export type TooManyTries = { kind: "too-many-tries"; seconds: number };

export type FoundServer = { kind: "new" } | { kind: "ready"; name: string };

export type SetupCheck = { kind: "ok" } | { kind: "wrong-setup-code" } | TooManyTries;

export type SignedIn = { kind: "ok"; account: Account };

export type SetupResult = SignedIn | { kind: "wrong-setup-code" } | TooManyTries;

export type LoginResult = SignedIn | { kind: "unknown-user" | "wrong-password" | "disabled" } | TooManyTries;

export type ResetResult = SignedIn | { kind: "unknown-user" | "wrong-key" | "disabled" } | TooManyTries;

export type InviteLookup =
  | { kind: "open" | "expired" | "used" | "revoked"; serverName: string; invitedBy: Person | null }
  | { kind: "unknown-invite" }
  | TooManyTries;

export type Availability =
  | { kind: "free" | "taken" }
  | { kind: "held"; until: number }
  | { kind: "unknown-invite" | "closed-invite" }
  | TooManyTries;

export type JoinResult =
  SignedIn | { kind: "unknown-invite" | "closed-invite" | "username-unavailable" } | TooManyTries;

export type UnlockResult = { kind: "ok" } | { kind: "wrong-password" } | TooManyTries;

export type CreatedInvite = { token: string; expiresAt: number };

export type ServersBridge = {
  lookUp(origin: string): Promise<FoundServer>;
  checkSetupCode(origin: string, setupCode: string): Promise<SetupCheck>;
  setUp(origin: string, setup: ServerSetup): Promise<SetupResult>;
  logIn(origin: string, username: string, password: string): Promise<LoginResult>;
  reset(origin: string, username: string, recoveryKey: string, password: string): Promise<ResetResult>;
  lookUpInvite(origin: string, token: string): Promise<InviteLookup>;
  availability(origin: string, token: string, username: string): Promise<Availability>;
  join(origin: string, token: string, newcomer: Newcomer): Promise<JoinResult>;
};

export type AccountsBridge = {
  list(): Promise<Account[]>;
  logOut(origin: string, username: string): Promise<Account[]>;
  unlock(origin: string, username: string, password: string): Promise<UnlockResult>;
  changePassword(origin: string, username: string, currentPassword: string, newPassword: string): Promise<UnlockResult>;
  replaceRecoveryKey(
    origin: string,
    username: string,
    password: string,
    words: readonly string[],
  ): Promise<UnlockResult>;
  createInvite(origin: string, username: string): Promise<CreatedInvite>;
  revokeInvite(origin: string, username: string, token: string): Promise<void>;
};

export type ClipboardBridge = {
  readText(): Promise<string>;
};

export type WebBridge = {
  open(url: string): Promise<void>;
};

export type Bridge = {
  servers: ServersBridge;
  accounts: AccountsBridge;
  clipboard: ClipboardBridge;
  web: WebBridge;
};

export const isOrigin = (value: unknown): value is string => typeof value === "string" && isServerOrigin(value);

export function isWebAddress(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export const isRecoveryWords = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length === 12 &&
  value.every((word) => typeof word === "string" && /^[a-z]+$/i.test(word));

export function isNewcomer(value: unknown): value is Newcomer {
  if (!hasExactKeys(value, ["username", "displayName", "password", "recoveryKey"])) return false;
  return (
    typeof Reflect.get(value, "username") === "string" &&
    typeof Reflect.get(value, "displayName") === "string" &&
    typeof Reflect.get(value, "password") === "string" &&
    isRecoveryWords(Reflect.get(value, "recoveryKey"))
  );
}

export function isServerSetup(value: unknown): value is ServerSetup {
  if (!hasExactKeys(value, ["setupCode", "serverName", "admin"])) return false;
  return (
    typeof Reflect.get(value, "setupCode") === "string" &&
    typeof Reflect.get(value, "serverName") === "string" &&
    isNewcomer(Reflect.get(value, "admin"))
  );
}

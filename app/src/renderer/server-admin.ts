// Server admin domain rules for Settings and ManageServer: admin eligibility, tab resolution, and A3/A4 action guards.
import type { AccountCatalog, Person, ServerDirectory, ServerUser, UserChange } from "../bridge";

export type ServerGroup = { serverAddress: string; serverName: string; entries: AccountCatalog[] };

export type SettingsTab =
  | { kind: "account"; accountId: string }
  | { kind: "server"; serverAddress: string; accountId?: string }
  | { kind: "appearance" };

export type DirectoryState =
  | { kind: "loading" }
  | { kind: "ready"; directory: ServerDirectory; refreshError?: string }
  | { kind: "error"; message: string };

export type DirectoriesByAccountId = ReadonlyMap<string, ServerDirectory>;

export type UserAction = Exclude<UserChange, "restore">;

export function groupCatalogByServer(catalog: readonly AccountCatalog[]): ServerGroup[] {
  const groups = new Map<string, ServerGroup>();
  for (const entry of catalog) {
    const { serverAddress, serverName } = entry.account;
    const group = groups.get(serverAddress);
    if (group === undefined) groups.set(serverAddress, { serverAddress, serverName, entries: [entry] });
    else group.entries.push(entry);
  }
  return [...groups.values()];
}

export function managesServer(entry: AccountCatalog, directories: DirectoriesByAccountId): boolean {
  if (entry.connection === "disabled" || entry.connection === "deleted" || entry.connection === "unauthorized") {
    return false;
  }
  const directory = directories.get(entry.accountId);
  if (directory === undefined) return entry.account.role === "admin";
  if (directory.kind !== "user") return false;
  const me = directory.users.find((user) => user.username === entry.account.username);
  return me !== undefined && me.role === "admin" && !me.disabled;
}

export function adminAccountFor(
  group: ServerGroup,
  directories: DirectoriesByAccountId,
  preferredAccountId?: string,
): AccountCatalog | undefined {
  if (preferredAccountId !== undefined) {
    const preferred = group.entries.find(
      (entry) => entry.accountId === preferredAccountId && managesServer(entry, directories),
    );
    if (preferred !== undefined) return preferred;
  }
  return (
    group.entries.find((entry) => entry.connection === "connected" && managesServer(entry, directories)) ??
    group.entries.find((entry) => managesServer(entry, directories))
  );
}

export function resolveSettingsTab(
  tab: SettingsTab | undefined,
  catalog: readonly AccountCatalog[],
  directories: DirectoriesByAccountId,
): SettingsTab | undefined {
  if (tab?.kind === "appearance") return tab;
  const first = catalog[0];
  if (first === undefined) return undefined;
  const fallback: SettingsTab = { kind: "account", accountId: first.accountId };
  if (tab === undefined) return fallback;
  if (tab.kind === "account") return catalog.some((entry) => entry.accountId === tab.accountId) ? tab : fallback;
  const group = groupCatalogByServer(catalog).find((candidate) => candidate.serverAddress === tab.serverAddress);
  if (group === undefined) return fallback;
  if (adminAccountFor(group, directories) !== undefined) return tab;
  const [own] = group.entries;
  return own === undefined ? fallback : { kind: "account", accountId: own.accountId };
}

export function orderServerUsers(users: readonly ServerUser[], actingUsername: string): ServerUser[] {
  const you = users.filter((user) => user.username === actingUsername);
  return [...you, ...users.filter((user) => user.username !== actingUsername)];
}

export function filterServerUsers(users: readonly ServerUser[], query: string): ServerUser[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [...users];
  return users.filter(
    (user) => user.displayName.toLowerCase().includes(needle) || user.username.toLowerCase().includes(needle),
  );
}

export function userActionsFor(user: ServerUser, actingUsername: string, enabledAdminCount: number): UserAction[] {
  if (user.username === actingUsername) return [];
  const lastAdmin = user.role === "admin" && !user.disabled && enabledAdminCount <= 1;
  const actions: UserAction[] = [];
  if (user.role === "admin") {
    if (!lastAdmin) actions.push("remove-admin");
  } else {
    actions.push("make-admin");
  }
  if (user.disabled) actions.push("enable");
  else if (!lastAdmin) actions.push("disable");
  if (!lastAdmin) actions.push("delete");
  return actions;
}

export const countEnabledAdmins = (users: readonly ServerUser[]): number =>
  users.filter((user) => user.role === "admin" && !user.disabled).length;

/** Projects an Admin's directory answer to what a sibling Account on the same Server may see (A5, A15, I8). */
export function directoryForSibling(directory: ServerDirectory, siblingUsername: string): ServerDirectory | undefined {
  if (directory.kind !== "user") return undefined;
  const deleted = directory.deleted.find((user) => user.username === siblingUsername);
  if (deleted !== undefined) return { kind: "deleted", heldUntil: deleted.heldUntil };
  const person = directory.users.find((user) => user.username === siblingUsername);
  if (person === undefined) return undefined;
  if (person.disabled) return { kind: "refused", reason: "disabled" };
  if (person.role === "admin") return directory;
  return {
    kind: "user",
    serverName: directory.serverName,
    users: directory.users.filter((user) => !user.disabled),
    deleted: [],
    invites: [],
  };
}

export const personDisplayName = (person: Person): string => person.displayName.trim() || person.username;

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

export const formatShortDate = (timestamp: number): string => shortDate.format(new Date(timestamp));

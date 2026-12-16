// What Settings and ManageServer decide about Servers and their Users: which Account may manage each Server, which
// pane stays open as roles change, and which changes an Admin may offer for a User (A3, A4).
import type { AccountCatalog, Person, ServerDirectory, ServerUser, UserChange } from "../bridge";

/** The signed-in Accounts on one Server, in catalog order. */
export type ServerGroup = { serverAddress: string; serverName: string; entries: AccountCatalog[] };

/** The Settings pane: one Account, or a Server one of its Accounts manages as an Admin. */
export type SettingsTab = { kind: "account"; accountId: string } | { kind: "server"; serverAddress: string };

/** The latest directory each Account read from its Server, by Account ID. */
export type Directories = ReadonlyMap<string, ServerDirectory>;

/** A change offered from a User's menu; Undo (`restore`) lives with the deleted Users instead. */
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

/**
 * Whether the Account may manage its Server: it is an Admin by its latest directory, or by its role at login until
 * one loads. A disabled or deleted Account manages nothing.
 */
export function managesServer(entry: AccountCatalog, directories: Directories): boolean {
  if (entry.connection === "disabled" || entry.connection === "deleted") return false;
  const directory = directories.get(entry.accountId);
  if (directory === undefined) return entry.account.role === "admin";
  if (directory.kind === "deleted") return false;
  const me = directory.users.find((user) => user.username === entry.account.username);
  return me !== undefined && me.role === "admin" && !me.disabled;
}

/** The first of the group's Accounts that manages its Server. */
export const adminAccountFor = (group: ServerGroup, directories: Directories): AccountCatalog | undefined =>
  group.entries.find((entry) => managesServer(entry, directories));

/**
 * The pane to show for `tab`: itself while it still applies, else its Server's first Account, else the first
 * Account. Undefined once no Account is signed in.
 */
export function resolveSettingsTab(
  tab: SettingsTab | undefined,
  catalog: readonly AccountCatalog[],
  directories: Directories,
): SettingsTab | undefined {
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

/** The acting Admin first, as "You", then everyone else in the Server's order, oldest first. */
export function orderServerUsers(users: readonly ServerUser[], actingUsername: string): ServerUser[] {
  const you = users.filter((user) => user.username === actingUsername);
  return [...you, ...users.filter((user) => user.username !== actingUsername)];
}

/** Users whose Display name or username holds `query`, ignoring case; a blank query keeps everyone. */
export function filterServerUsers(users: readonly ServerUser[], query: string): ServerUser[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [...users];
  return users.filter(
    (user) => user.displayName.toLowerCase().includes(needle) || user.username.toLowerCase().includes(needle),
  );
}

/**
 * The changes an Admin may make to `user`: none to their own User (A3), and nothing that would leave the Server
 * without an enabled Admin (A4).
 */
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

/** The name a Person goes by: their Display name, or their username when they set none. */
export const personDisplayName = (person: Person): string => person.displayName.trim() || person.username;

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** A day such as "Dec 23", for undo deadlines and Invite expiries. */
export const formatShortDate = (timestamp: number): string => shortDate.format(new Date(timestamp));

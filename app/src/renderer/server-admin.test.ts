import { describe, expect, it } from "vitest";
import type { AccountCatalog, ConnectionState, Role, ServerDirectory, ServerUser } from "../bridge";
import {
  adminAccountFor,
  countEnabledAdmins,
  directoryForSibling,
  filterServerUsers,
  formatShortDate,
  groupCatalogByServer,
  managesServer,
  orderServerUsers,
  personDisplayName,
  resolveSettingsTab,
  userActionsFor,
} from "./server-admin";

const home = "https://home.example";
const work = "https://work.example";

function entry(accountId: string, serverAddress: string, username: string, role: Role = "user"): AccountCatalog {
  return {
    accountId,
    account: { serverAddress, serverName: serverAddress === home ? "Home" : "Work", username, displayName: "", role },
    connection: "connected",
    spaces: [],
  };
}

function user(username: string, role: Role = "user", disabled = false): ServerUser {
  return { id: `id-${username}`, username, displayName: username.toUpperCase(), role, disabled };
}

function directory(users: ServerUser[]): ServerDirectory {
  return { kind: "user", serverName: "Home", users, deleted: [], invites: [] };
}

describe("groupCatalogByServer", () => {
  it("groups Accounts by Server, keeping the catalog's Server and Account order", () => {
    const catalog = [entry("a", work, "ada"), entry("b", home, "bo"), entry("c", work, "cy")];
    expect(
      groupCatalogByServer(catalog).map((group) => [group.serverName, group.entries.map((e) => e.accountId)]),
    ).toEqual([
      ["Work", ["a", "c"]],
      ["Home", ["b"]],
    ]);
    expect(groupCatalogByServer([])).toEqual([]);
  });
});

describe("adminAccountFor", () => {
  const groupOf = (...entries: AccountCatalog[]) => {
    const [group] = groupCatalogByServer(entries);
    if (group === undefined) throw new Error("Expected one Server");
    return group;
  };

  it("falls back to the role at login until a directory loads", () => {
    const admin = entry("a", home, "ada", "admin");
    expect(adminAccountFor(groupOf(entry("b", home, "bo"), admin), new Map())).toBe(admin);
    expect(adminAccountFor(groupOf(entry("b", home, "bo")), new Map())).toBeUndefined();
  });

  it("prefers the live directory's role over the role at login", () => {
    const demoted = entry("a", home, "ada", "admin");
    const promoted = entry("b", home, "bo");
    const directories = new Map([
      ["a", directory([user("ada"), user("bo", "admin")])],
      ["b", directory([user("ada"), user("bo", "admin")])],
    ]);
    expect(adminAccountFor(groupOf(demoted, promoted), directories)).toBe(promoted);
    expect([managesServer(demoted, directories), managesServer(promoted, directories)]).toEqual([false, true]);
    expect(adminAccountFor(groupOf(demoted), new Map([["a", directory([user("ada")])]]))).toBeUndefined();
  });

  it.each<ConnectionState>(["disabled", "deleted", "unauthorized"])("leaves out a %s Account", (connection) => {
    const admin = { ...entry("a", home, "ada", "admin"), connection };
    expect(adminAccountFor(groupOf(admin), new Map())).toBeUndefined();
  });

  it("prefers a connected eligible Admin over an offline one on the same Server", () => {
    const offline = { ...entry("a", home, "ada", "admin"), connection: "offline" as const };
    const connected = entry("b", home, "bea", "admin");
    expect(adminAccountFor(groupOf(offline, connected), new Map())).toBe(connected);
    expect(adminAccountFor(groupOf(offline), new Map())).toBe(offline);
  });

  it("honors a preferred eligible Admin accountId and falls back if it stops managing the Server", () => {
    const ada = entry("a", home, "ada", "admin");
    const bea = entry("b", home, "bea", "admin");
    expect(adminAccountFor(groupOf(ada, bea), new Map(), "b")).toBe(bea);
    const beaDemoted = new Map([["b", directory([user("ada", "admin"), user("bea")])]]);
    expect(adminAccountFor(groupOf(ada, bea), beaDemoted, "b")).toBe(ada);
  });

  it("leaves out an Account its directory shows deleted, disabled, or refused", () => {
    const admin = entry("a", home, "ada", "admin");
    const deleted: ServerDirectory = { kind: "deleted", heldUntil: 1 };
    const refused: ServerDirectory = { kind: "refused", reason: "disabled" };
    expect(adminAccountFor(groupOf(admin), new Map([["a", deleted]]))).toBeUndefined();
    expect(adminAccountFor(groupOf(admin), new Map([["a", refused]]))).toBeUndefined();
    const disabled = directory([user("ada", "admin", true)]);
    expect(adminAccountFor(groupOf(admin), new Map([["a", disabled]]))).toBeUndefined();
  });
});

describe("resolveSettingsTab", () => {
  const ada = entry("a", home, "ada", "admin");
  const bo = entry("b", work, "bo");
  const catalog = [ada, bo];

  it("opens on the first Account when no pane is asked for, and on nothing once every Account logged out", () => {
    expect(resolveSettingsTab(undefined, catalog, new Map())).toEqual({ kind: "account", accountId: "a" });
    expect(resolveSettingsTab({ kind: "account", accountId: "a" }, [], new Map())).toBeUndefined();
  });

  it("keeps an Account's pane until it logs out", () => {
    expect(resolveSettingsTab({ kind: "account", accountId: "b" }, catalog, new Map())).toEqual({
      kind: "account",
      accountId: "b",
    });
    expect(resolveSettingsTab({ kind: "account", accountId: "b" }, [ada], new Map())).toEqual({
      kind: "account",
      accountId: "a",
    });
  });

  it("keeps Appearance open whatever Accounts there are", () => {
    expect(resolveSettingsTab({ kind: "appearance" }, catalog, new Map())).toEqual({ kind: "appearance" });
    expect(resolveSettingsTab({ kind: "appearance" }, [], new Map())).toEqual({ kind: "appearance" });
  });

  it("keeps a Server's pane while an Account manages it, then shows that Server's Account", () => {
    const tab = { kind: "server", serverAddress: home } as const;
    expect(resolveSettingsTab(tab, catalog, new Map())).toEqual(tab);
    const demoted = new Map([["a", directory([user("ada")])]]);
    expect(resolveSettingsTab(tab, catalog, demoted)).toEqual({ kind: "account", accountId: "a" });
    expect(resolveSettingsTab(tab, [bo], new Map())).toEqual({ kind: "account", accountId: "b" });
    expect(resolveSettingsTab({ kind: "server", serverAddress: work }, catalog, new Map())).toEqual({
      kind: "account",
      accountId: "b",
    });
  });
});

describe("People lists", () => {
  const users = [user("ada", "admin"), user("bo"), user("cy"), { ...user("dee"), displayName: "Deirdre Bow" }];

  it("puts the acting Admin first, then everyone else oldest first", () => {
    expect(orderServerUsers(users, "cy").map((u) => u.username)).toEqual(["cy", "ada", "bo", "dee"]);
    expect(orderServerUsers(users, "nobody").map((u) => u.username)).toEqual(["ada", "bo", "cy", "dee"]);
  });

  it("filters by Display name or username, ignoring case and surrounding space", () => {
    expect(filterServerUsers(users, "  BO ").map((u) => u.username)).toEqual(["bo", "dee"]);
    expect(filterServerUsers(users, "dee").map((u) => u.username)).toEqual(["dee"]);
    expect(filterServerUsers(users, "").map((u) => u.username)).toEqual(["ada", "bo", "cy", "dee"]);
    expect(filterServerUsers(users, "zz")).toEqual([]);
  });
});

describe("userActionsFor", () => {
  it("offers nothing for the acting Admin's own User (A3)", () => {
    expect(userActionsFor(user("ada", "admin"), "ada", 2)).toEqual([]);
    expect(userActionsFor(user("ada"), "ada", 2)).toEqual([]);
  });

  it("offers each change that fits the User's role and state", () => {
    expect(userActionsFor(user("bo"), "ada", 1)).toEqual(["make-admin", "disable", "delete"]);
    expect(userActionsFor(user("bo", "user", true), "ada", 1)).toEqual(["make-admin", "enable", "delete"]);
    expect(userActionsFor(user("bo", "admin"), "ada", 2)).toEqual(["remove-admin", "disable", "delete"]);
    expect(userActionsFor(user("bo", "admin", true), "ada", 1)).toEqual(["remove-admin", "enable", "delete"]);
  });

  it("never offers to demote, disable, or delete the only enabled Admin (A4)", () => {
    expect(userActionsFor(user("bo", "admin"), "ada", 1)).toEqual([]);
  });

  it("counts only enabled Admins", () => {
    expect(countEnabledAdmins([user("ada", "admin"), user("bo", "admin", true), user("cy")])).toBe(1);
  });
});

describe("directoryForSibling", () => {
  const full: ServerDirectory = {
    kind: "user",
    serverName: "Workshop",
    users: [user("ada", "admin"), user("bea", "admin"), user("cy", "user"), user("dan", "user", true)],
    deleted: [{ username: "eve", displayName: "Eve", heldUntil: 999 }],
    invites: [{ token: "tok1", expiresAt: 1000, createdBy: { username: "ada", displayName: "Ada" } }],
  };

  it("shares the full directory with an enabled Admin sibling", () => {
    expect(directoryForSibling(full, "bea")).toBe(full);
  });

  it("strips disabled Users, deleted Users, and open Invites for a non-Admin sibling (A5, A15, I8)", () => {
    expect(directoryForSibling(full, "cy")).toEqual({
      kind: "user",
      serverName: "Workshop",
      users: [user("ada", "admin"), user("bea", "admin"), user("cy", "user")],
      deleted: [],
      invites: [],
    });
  });

  it("marks a disabled sibling refused and a deleted sibling deleted", () => {
    expect(directoryForSibling(full, "dan")).toEqual({ kind: "refused", reason: "disabled" });
    expect(directoryForSibling(full, "eve")).toEqual({ kind: "deleted", heldUntil: 999 });
    expect(directoryForSibling(full, "ghost")).toBeUndefined();
  });
});

describe("display helpers", () => {
  it("names a Person by Display name, else username", () => {
    expect(personDisplayName({ username: "ada", displayName: "Ada L." })).toBe("Ada L.");
    expect(personDisplayName({ username: "ada", displayName: "   " })).toBe("ada");
  });

  it("formats a short day", () => {
    expect(formatShortDate(new Date(2026, 11, 23, 12).getTime())).toBe("Dec 23");
  });
});

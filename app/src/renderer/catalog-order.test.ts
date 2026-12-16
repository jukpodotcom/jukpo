import { describe, expect, it } from "vitest";
import type { AccountCatalog, SpaceSummary } from "../bridge";
import { moveIdInOrder, parseSavedOrder, sortByIds } from "./catalog-order";

const space = (id: string, name: string): SpaceSummary => ({
  id,
  accountId: "a1",
  serverAddress: "http://127.0.0.1:4000",
  name,
  color: null,
  icon: null,
  role: "owner",
  folderCount: 0,
  noteCount: 0,
  createdAt: 100,
  updatedAt: 100,
  shared: false,
  locked: false,
  held: false,
  refusal: null,
  hasRefusedEdits: false,
});

const entry = (accountId: string, serverName: string): AccountCatalog => ({
  accountId,
  account: {
    serverAddress: `http://127.0.0.1:${accountId === "a1" ? 4100 : 4101}`,
    serverName,
    username: "ada",
    displayName: "Ada",
    role: "admin",
  },
  connection: "connected",
  spaces: [],
});

describe("catalog-order", () => {
  it("orders spaces and accounts by saved ids and appends new ones at the end", () => {
    const spaces = [space("s1", "One"), space("s2", "Two"), space("s3", "Three")];
    expect(sortByIds(spaces, (s) => s.id, ["s3", "missing", "s1"]).map((s) => s.id)).toEqual(["s3", "s1", "s2"]);
    expect(sortByIds(spaces, (s) => s.id, undefined).map((s) => s.id)).toEqual(["s1", "s2", "s3"]);

    const accounts = [entry("a1", "Home"), entry("a2", "Work"), entry("a3", "Lab")];
    expect(sortByIds(accounts, (e) => e.accountId, ["a2", "a3"]).map((e) => e.accountId)).toEqual(["a2", "a3", "a1"]);
  });

  it("moves a space or account before or after a target", () => {
    expect(moveIdInOrder(["s1", "s2", "s3"], "s3", "s1", "before")).toEqual(["s3", "s1", "s2"]);
    expect(moveIdInOrder(["s1", "s2", "s3"], "s1", "s2", "after")).toEqual(["s2", "s1", "s3"]);
    expect(moveIdInOrder(["s1", "s2", "s3"], "s2", "s2", "before")).toEqual(["s1", "s2", "s3"]);
    expect(moveIdInOrder(["s1", "s2"], "missing", "s1", "before")).toEqual(["s1", "s2"]);

    expect(moveIdInOrder(["a1", "a2"], "a2", "a1", "before")).toEqual(["a2", "a1"]);
  });

  it("parses structured and legacy saved orders safely and drops malformed entries", () => {
    expect(parseSavedOrder('{"accounts":["a2","a1"],"spaces":{"a1":["s2","s1"],"bad":[1,2]}}')).toEqual({
      accounts: ["a2", "a1"],
      spaces: { a1: ["s2", "s1"] },
    });
    expect(parseSavedOrder('{"a1":["s2","s1"],"bad":[1,2]}')).toEqual({
      accounts: [],
      spaces: { a1: ["s2", "s1"] },
    });
    expect(parseSavedOrder("not json")).toEqual({ accounts: [], spaces: {} });
    expect(parseSavedOrder(null)).toEqual({ accounts: [], spaces: {} });
  });
});

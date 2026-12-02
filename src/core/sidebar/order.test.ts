import { describe, expect, it } from "vitest";
import { compareNames, DEFAULT_SORT, orderFolders, orderSpaces, SORTS, validSort } from "./order";

const space = (title: string, created: number, lastActivity: number | null = null) => ({
  title,
  created,
  lastActivity,
});
const titles = (xs: readonly { title: string }[]) => xs.map((x) => x.title);

describe("the sort menu", () => {
  it("lists the six choices in order with Name (A to Z) first and the default", () => {
    expect(SORTS.map((s) => s.label)).toEqual([
      "Name (A to Z)",
      "Name (Z to A)",
      "Modified time (new to old)",
      "Modified time (old to new)",
      "Created time (new to old)",
      "Created time (old to new)",
    ]);
    expect(DEFAULT_SORT).toBe("name-asc");
  });
  it("a stored choice that is not on the menu is the default", () => {
    expect(validSort("modified-asc")).toBe("modified-asc");
    expect(validSort("active")).toBe("name-asc");
    expect(validSort(undefined)).toBe("name-asc");
  });
});

describe("names compare", () => {
  it("without case or accents", () => {
    expect(
      titles(orderSpaces([space("zebra", 1), space("Étude", 2), space("apple", 3), space("Eagle", 4)], "name-asc")),
    ).toEqual(["apple", "Eagle", "Étude", "zebra"]);
  });
  it("with numbers by value", () => {
    expect(titles(orderSpaces([space("Space 10", 1), space("Space 2", 2), space("Space 01", 3)], "name-asc"))).toEqual([
      "Space 01",
      "Space 2",
      "Space 10",
    ]);
    expect(compareNames("a", "a1")).toBeLessThan(0);
  });
  it("Name (Z to A) reverses them, and equal names keep the order given", () => {
    expect(titles(orderSpaces([space("b", 1), space("c", 2), space("a", 3)], "name-desc"))).toEqual(["c", "b", "a"]);
    const same = [
      { ...space("x", 1), tag: 1 },
      { ...space("X", 2), tag: 2 },
    ];
    expect(orderSpaces(same, "name-asc").map((s) => s.tag)).toEqual([1, 2]);
    expect(orderSpaces(same, "name-desc").map((s) => s.tag)).toEqual([1, 2]);
  });
});

describe("times", () => {
  const items = [space("a", 100, 900), space("b", 300), space("c", 200, 500)];
  it("modified is the latest answer, else created", () => {
    expect(titles(orderSpaces(items, "modified-desc"))).toEqual(["a", "c", "b"]);
    expect(titles(orderSpaces(items, "modified-asc"))).toEqual(["b", "c", "a"]);
  });
  it("created ignores answers", () => {
    expect(titles(orderSpaces(items, "created-desc"))).toEqual(["b", "c", "a"]);
    expect(titles(orderSpaces(items, "created-asc"))).toEqual(["a", "c", "b"]);
  });
  it("a tie falls back to name A to Z whichever way the time runs", () => {
    const tied = [space("b", 1), space("a", 1), space("c", 1)];
    expect(titles(orderSpaces(tied, "created-desc"))).toEqual(["a", "b", "c"]);
    expect(titles(orderSpaces(tied, "modified-asc"))).toEqual(["a", "b", "c"]);
  });
});

describe("folders among themselves", () => {
  const folders = [{ title: "Physics" }, { title: "chemistry" }, { title: "Art" }];
  it("A to Z under every sort but Name (Z to A)", () => {
    for (const sort of ["name-asc", "modified-desc", "modified-asc", "created-desc", "created-asc"] as const)
      expect(titles(orderFolders(folders, sort))).toEqual(["Art", "chemistry", "Physics"]);
    expect(titles(orderFolders(folders, "name-desc"))).toEqual(["Physics", "chemistry", "Art"]);
  });
});

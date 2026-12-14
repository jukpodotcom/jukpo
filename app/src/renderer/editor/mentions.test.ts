import { describe, expect, it } from "vitest";
import type { NoteSummary } from "../../bridge";
import { longDate, matchMentions, type MentionSources } from "./mentions";

const note = (id: string, title: string, updatedAt: number): NoteSummary => ({
  id,
  spaceId: "space",
  parentId: null,
  title,
  icon: null,
  createdAt: null,
  updatedAt,
});

const sources: MentionSources = {
  people: [
    { username: "ada", displayName: "Ada Lovelace" },
    { username: "grace", displayName: "Grace Hopper" },
    { username: "alan", displayName: "" },
  ],
  notes: [note("self", "Launch plan", 3), note("trip", "Trip to Lisbon", 1), note("plan", "Plan B", 2)],
  self: "self",
  today: new Date(2026, 11, 13),
};

const rows = (query: string) => matchMentions(query, sources).map((item) => `${item.section}: ${item.label}`);

describe("matchMentions", () => {
  it("offers people, then Notes newest first, then named days for no words", () => {
    expect(rows("")).toEqual([
      "People: Ada Lovelace",
      "People: Grace Hopper",
      "People: alan",
      "Notes: Plan B",
      "Notes: Trip to Lisbon",
      "Dates: Today",
      "Dates: Tomorrow",
      "Dates: Yesterday",
    ]);
  });

  it("leaves out the Note being edited", () => {
    expect(rows("launch")).toEqual([]);
  });

  it("ranks names starting with the words before words inside them", () => {
    expect(rows("l")).toEqual(["People: Ada Lovelace", "People: alan", "Notes: Trip to Lisbon", "Notes: Plan B"]);
    expect(rows("gra")).toEqual(["People: Grace Hopper"]);
  });

  it("stores named and typed days as YYYY-MM-DD in local time", () => {
    const dates = (query: string) =>
      matchMentions(query, sources).flatMap((item) => (item.kind === "date" ? [item.date] : []));
    expect(dates("to")).toEqual(["2026-12-13", "2026-12-14"]);
    expect(dates("yesterday")).toEqual(["2026-12-12"]);
    expect(dates("2027-02-28")).toEqual(["2027-02-28"]);
    expect(dates("2027-02-30")).toEqual([]);
  });

  it("links a Note by its ID and a person by their username", () => {
    const [person] = matchMentions("grace", sources);
    expect(person).toMatchObject({ kind: "person", person: { username: "grace" } });
    const [linked] = matchMentions("lisbon", sources);
    expect(linked).toMatchObject({ kind: "note", noteId: "trip" });
  });
});

describe("longDate", () => {
  it("writes a stored day out in full and leaves anything else as stored", () => {
    expect(longDate("2026-12-13")).toBe(
      new Date(2026, 11, 13).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }),
    );
    expect(longDate("someday")).toBe("someday");
  });
});

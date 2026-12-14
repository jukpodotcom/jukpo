import { describe, expect, it } from "vitest";
import type { NoteSummary } from "../../bridge";
import { matchMentions, type MentionSources } from "./mentions";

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
  notes: [note("self", "Launch plan", 3), note("trip", "Trip to Lisbon", 1), note("plan", "Plan B", 2)],
  self: "self",
};

const rows = (query: string) => matchMentions(query, sources).map((item) => item.label);

describe("matchMentions", () => {
  it("lists other Notes newest first when query is empty", () => {
    expect(rows("")).toEqual(["Plan B", "Trip to Lisbon"]);
  });

  it("leaves out the Note being edited", () => {
    expect(rows("launch")).toEqual([]);
  });

  it("ranks prefix matches before word-start and substring matches", () => {
    expect(rows("l")).toEqual(["Trip to Lisbon", "Plan B"]);
    expect(rows("pl")).toEqual(["Plan B"]);
  });

  it("links a Note by its ID", () => {
    const [linked] = matchMentions("lisbon", sources);
    expect(linked).toMatchObject({ kind: "note", noteId: "trip" });
  });
});

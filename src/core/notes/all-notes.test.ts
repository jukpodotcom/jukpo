import { describe, expect, it } from "vitest";
import type { SpaceId } from "../ids";
import {
  bySpace,
  findNotes,
  keptOf,
  nothingYet,
  recent,
  rowOf,
  spaceHighlights,
  spaceSummary,
  type ListedCard,
  type NotesSpace,
} from "./all-notes";

const S = "s_aaaaaaaaaaaa" as SpaceId;
const T = "s_bbbbbbbbbbbb" as SpaceId;
const DAY = 86_400_000;
const NOW = Date.parse("2026-11-27T15:00:00Z");

const card = (
  key: string,
  title: string,
  text: string,
  edited: number | null,
  over: Partial<ListedCard> = {},
): ListedCard => ({
  key,
  kind: key === "space" ? "space" : "idea",
  title,
  area: null,
  text,
  firstLine: text.split("\n").slice(2).join(" ").trim(),
  edited,
  ready: false,
  ...over,
});
const hl = (id: string, quote: string, lesson = "l1", c = "c2") => ({ id, lesson, card: c, quote, note: null });
const idea = (id: string, title: string, highlights: ReturnType<typeof hl>[] = []) => ({
  id,
  title,
  highlights,
  lesson: { id: "l1", cards: [{ card: "c1" }, { card: "c2" }, { card: "c3" }] },
  earlierLessons: [],
});

/** A Space with two areas: Replication (Quorum, Lag) and Consensus (Raft); `ready` ideas have a key point ready. */
function space(
  id: SpaceId,
  title: string,
  cards: ListedCard[],
  ready: string[] = [],
  highlights: Record<string, ReturnType<typeof hl>[]> = {},
): NotesSpace {
  const ideas = {
    Replication: [idea("i_quorum", "Quorum", highlights["i_quorum"]), idea("i_lag", "Lag", highlights["i_lag"])],
    Consensus: [idea("i_raft", "Raft", highlights["i_raft"])],
  };
  const state = {
    id,
    title,
    areas: Object.entries(ideas).map(([t, list]) => ({ id: `a_${t}`, title: t, ideas: list })),
  };
  const learning = {
    ideas: new Map(
      Object.values(ideas)
        .flat()
        .map((i) => [
          i.id,
          { level: i.id === "i_quorum" ? "learned" : "new", points: [{ ready: ready.includes(i.id) }] },
        ]),
    ),
  };
  return { id, title, state: state as never, learning: learning as never, cards };
}

const never = () => false;

describe("All notes, by Space", () => {
  const ddia = space(
    S,
    "DDIA",
    [
      card("space", "Space notebook", "# DDIA\n\nPlans", NOW - DAY),
      card("i_raft", "Raft", "# Raft\n\nTerms", NOW, { area: "Consensus" }),
      card("i_quorum", "Quorum", "# Quorum\n\nw + r > n", NOW - 2 * DAY, { area: "Replication", ready: true }),
    ],
    ["i_quorum"],
  );

  it(
    "lists the notebook first, then the ideas' notes under their areas in the Space's order, and the " +
      "ideas without notes apart",
    () => {
      const [one] = bySpace([ddia], null, never);
      expect(one!.notebook).toMatchObject({ key: "space", firstLine: "Plans" });
      expect(one!.areas.map((a) => [a.title, a.rows.map((r) => r.title)])).toEqual([
        ["Replication", ["Quorum"]],
        ["Consensus", ["Raft"]],
      ]);
      expect(one!.without).toEqual([{ idea: "i_lag", title: "Lag", area: "Replication" }]);
      expect(one!.count).toBe(3);
    },
  );

  it("an idea with a key point ready is due, until its material was read lately; the notebook never is", () => {
    expect(bySpace([ddia], null, never)[0]!.areas[0]!.rows[0]!.due).toBe(true);
    expect(bySpace([ddia], null, (_s, i) => i === "i_quorum")[0]!.areas[0]!.rows[0]!.due).toBe(false);
    expect(rowOf([ddia], S, "space", never)!.due).toBe(false);
  });

  it("a notebook not read yet is there all the same, and a filter keeps one Space", () => {
    const fresh = space(T, "Stats", []);
    expect(bySpace([ddia, fresh], T, never).map((s) => [s.title, s.notebook.key, s.count])).toEqual([
      ["Stats", "space", 1],
    ]);
  });
});

describe("All notes, recent", () => {
  it(
    "every note with a file, newest first, under Today, Yesterday, Last 7 days and Earlier, by the " + "learner's days",
    () => {
      const s = space(S, "DDIA", [
        card("space", "Space notebook", "# DDIA\n\nPlans", NOW - DAY),
        card("i_raft", "Raft", "# Raft\n\nTerms", NOW - 3 * 60_000),
        card("i_quorum", "Quorum", "# Quorum\n\nx", NOW - 10 * DAY),
        card("i_lag", "Lag", "# Lag\n\ny", NOW - 3 * DAY),
      ]);
      const t = space(T, "Stats", [card("space", "Space notebook", "# Stats\n\n", null)]);
      expect(recent([s, t], null, never, NOW, 0).map((b) => [b.bucket, b.rows.map((r) => r.title)])).toEqual([
        ["Today", ["Raft"]],
        ["Yesterday", ["Space notebook"]],
        ["Last 7 days", ["Lag"]],
        ["Earlier", ["Quorum"]],
      ]);
      // Fifteen hours ahead of UTC, 15:00 is already tomorrow there: what was 3 minutes ago is still today, a day ago
      // is yesterday.
      expect(recent([s], null, never, NOW, 15 * 60).map((b) => b.bucket)).toEqual([
        "Today",
        "Yesterday",
        "Last 7 days",
        "Earlier",
      ]);
    },
  );
});

describe("highlights", () => {
  it("each says which card of its lesson it was kept on, or only the lesson when that is not known", () => {
    expect(
      keptOf(idea("i_q", "Q", [hl("h1", "a quorum"), hl("h2", "older", "l0", "c9")]) as never).map((k) => k.from),
    ).toEqual(["Lesson · card 2", "Lesson"]);
  });
  it("a Space's notebook gathers them by idea in the Space's order, a due idea's covered", () => {
    const s = space(S, "DDIA", [], ["i_raft"], { i_raft: [hl("h3", "a leader")], i_quorum: [hl("h1", "overlap")] });
    expect(spaceHighlights(s, never).map((g) => [g.title, g.area, g.due, g.kept.length])).toEqual([
      ["Quorum", "Replication", false, 1],
      ["Raft", "Consensus", true, 1],
    ]);
  });
});

describe("search", () => {
  const s = space(
    S,
    "DDIA",
    [
      card("space", "Space notebook", "# DDIA\n\nIs a Raft majority a quorum?", NOW),
      card("i_quorum", "Quorum", "# Quorum\n\nwrite to w\nthe quorums overlap\nnothing", NOW, { ready: true }),
    ],
    ["i_quorum"],
    { i_quorum: [hl("h1", "A quorum is enough nodes")], i_lag: [hl("h2", "a lagging quorum read")] },
  );

  it("groups matches by note, lines of the text and highlights, most matches first, and counts them", () => {
    const { found, summary } = findNotes([s], "quorum", null, never);
    expect(found.map((f) => [f.row.title, f.lines.length, f.kept.length, f.noted])).toEqual([
      ["Quorum", 1, 1, true],
      ["Space notebook", 1, 0, true],
      ["Lag", 0, 1, false],
    ]);
    expect(summary).toBe("4 matches in 3 notes, 2 of them in highlights");
    expect(found[0]!.lines[0]).toEqual({ text: "the quorums overlap", marks: [[4, 10]] });
  });

  it("every word must be somewhere in the note, one at least in its text or a highlight; a due note is said so", () => {
    expect(findNotes([s], "quorum overlap", null, never).found.map((f) => [f.row.title, f.row.due])).toEqual([
      ["Quorum", true],
    ]);
    expect(findNotes([s], "Quorum zebra", null, never).summary).toBe("No note holds that.");
    expect(findNotes([s], "   ", null, never)).toEqual({ found: [], summary: "" });
  });
});

describe("the empty page", () => {
  it("is shown while nothing is written and nothing kept, and says what each Space has", () => {
    const empty = space(S, "DDIA", [card("space", "Space notebook", "# DDIA\n\n", null)]);
    expect(nothingYet([empty])).toBe(true);
    expect(nothingYet([space(S, "DDIA", [], [], { i_lag: [hl("h", "x")] })])).toBe(false);
    expect(nothingYet([space(S, "DDIA", [card("i_raft", "Raft", "# Raft\n\nw", NOW)])])).toBe(false);
    expect(spaceSummary(empty)).toBe("3 ideas · 1 lesson read");
  });
});

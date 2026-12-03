import { describe, expect, it } from "vitest";
import type { AreaId, IdeaId, SpaceId } from "../ids";
import type { SpaceState } from "../record/replay";
import { highlights, label, runs, search, searchItems, shorten, words, type SearchItem } from "./search";
import { addFolder, moveTo, noFolders } from "../sidebar/folders";

const s = (n: number) => `s_${String(n).padStart(12, "0")}` as SpaceId;
const a = (n: number) => `a_${String(n).padStart(12, "0")}` as AreaId;
const i = (n: number) => `i_${String(n).padStart(12, "0")}` as IdeaId;
const f = (n: number) => `f_${String(n).padStart(12, "0")}` as const;

function space(
  n: number,
  title: string,
  areas: { id: AreaId | "unsorted"; title: string; ideas: string[] }[] = [],
  status: SpaceState["status"] = "live",
): SpaceState {
  let idea = n * 100;
  return {
    id: s(n),
    status,
    title,
    areas: areas.map((x) => ({ id: x.id, title: x.title, ideas: x.ideas.map((t) => ({ id: i(++idea), title: t })) })),
  } as unknown as SpaceState;
}

const chem = space(1, "Organic chemistry", [{ id: a(1), title: "Reactions", ideas: ["Substitution", "Elimination"] }]);
const bio = space(2, "Biology", [
  { id: a(2), title: "Cells", ideas: ["Organelles"] },
  { id: "unsorted", title: "Unsorted", ideas: ["Loose idea"] },
]);
const folders = moveTo(addFolder(noFolders(), f(1), "Chemistry"), s(1), f(1));
const items = searchItems([chem, bio, space(3, "Gone", [], "archived")], folders);
const lines = (q: string) => search(items, q).map((x) => `${x.group}: ${x.hits.map((h) => h.label.text).join(" | ")}`);

describe("what is findable", () => {
  it(
    "every live Space, area and idea, grouped Spaces, Areas, Ideas, each with its path; never " +
      "a folder or an archived Space",
    () => {
      expect(lines("")).toEqual([
        "Spaces: Chemistry › Organic chemistry | Biology",
        "Areas: Chemistry › Organic chemistry › Reactions | Biology › Cells",
        "Ideas: Chemistry › Organic chemistry › Reactions › Substitution | Chemistry › Organic chemistry › Reactions " +
          "› Elimination | Biology › Cells › Organelles | Biology › Loose idea",
      ]);
    },
  );
  it("an idea in Unsorted has no area in its path, and Unsorted is not an area", () => {
    expect(items.find((x) => x.title === "Loose idea")!.path).toEqual(["Biology"]);
    expect(items.some((x) => x.title === "Unsorted")).toBe(false);
  });
  it("choosing a result goes to its Space, and its area or idea", () => {
    expect(items.find((x) => x.title === "Substitution")!.target).toEqual({ space: s(1), area: a(1), idea: i(101) });
    expect(items.find((x) => x.title === "Cells")!.target).toEqual({ space: s(2), area: a(2) });
    expect(items.find((x) => x.title === "Biology")!.target).toEqual({ space: s(2) });
  });
});

describe("matching", () => {
  it("every word must be somewhere in the name or the path, in any order", () => {
    expect(lines("reactions chem")).toEqual([
      "Areas: Chemistry › Organic chemistry › Reactions",
      "Ideas: Chemistry › Organic chemistry › Reactions › Substitution | Chemistry › Organic chemistry › Reactions " +
        "› Elimination",
    ]);
    expect(lines("zzz")).toEqual([]);
  });
  it("ignores case and accents, on both sides", () => {
    const it: SearchItem[] = [{ key: "x", group: "Spaces", title: "Étude de cas", path: [], target: { space: s(9) } }];
    expect(search(it, "ETUDE").length).toBe(1);
    expect(search([{ ...it[0]!, title: "etude" }], "Étu").length).toBe(1);
  });
  it("splits what is typed at punctuation, so a hyphen typed finds the words apart, accents folded too", () => {
    const it: SearchItem[] = [
      { key: "x", group: "Ideas", title: "ATP synthase", path: ["Café"], target: { space: s(9) } },
    ];
    expect(words("ATP-synthase, (café)")).toEqual(["atp", "synthase", "cafe"]);
    expect(search(it, "atp-synthase").length).toBe(1);
    expect(search(it, "synthase/cafe").length).toBe(1);
  });
  it("the path is matched, so a search for the folder lists the Spaces in it", () => {
    expect(lines("chemistry").map((l) => l.split(":")[0])).toEqual(["Spaces", "Areas", "Ideas"]);
    expect(lines("chemistry")[0]).toBe("Spaces: Chemistry › Organic chemistry");
  });
});

describe("ranking", () => {
  const set: SearchItem[] = ["Hashing basics", "Consistent hashing", "Rehash", "Cooking", "Algorithms"].map(
    (title, n) => ({
      key: String(n),
      group: "Ideas",
      title,
      path: n === 3 ? ["Hash tables"] : n === 4 ? ["Hash"] : [],
      target: { space: s(1) },
    }),
  );
  it(
    "name starts with the word, then a name word starts with it, then the name holds it, then " + "only the path does",
    () => {
      expect(search(set, "hash")[0]!.hits.map((h) => h.item.title)).toEqual([
        "Hashing basics",
        "Consistent hashing",
        "Rehash",
        "Cooking",
        "Algorithms",
      ]);
    },
  );
  it("a name match always ranks above a path match, whatever the order given", () => {
    expect(search([...set].reverse(), "hash")[0]!.hits.map((h) => h.item.title)).toEqual([
      "Hashing basics",
      "Consistent hashing",
      "Rehash",
      "Algorithms",
      "Cooking",
    ]);
  });
  it("equal ranks keep the order given", () => {
    const same: SearchItem[] = ["b", "a", "c"].map((t) => ({
      key: t,
      group: "Spaces",
      title: `${t} x`,
      path: [],
      target: { space: s(1) },
    }));
    expect(search(same, "x")[0]!.hits.map((h) => h.item.title)).toEqual(["b x", "a x", "c x"]);
  });
  it("lists a few per group and says how many more matched", () => {
    const many: SearchItem[] = Array.from({ length: 9 }, (_, n) => ({
      key: String(n),
      group: "Spaces",
      title: `Space ${n}`,
      path: [],
      target: { space: s(1) },
    }));
    const [section] = search(many, "space");
    expect([section!.hits.length, section!.more]).toEqual([6, 3]);
    expect(search(many, "space").flatMap((s) => s.hits).length).toBe(6);
  });
});

describe("bold", () => {
  it("marks every matched stretch in the path and the name, as ranges of the line", () => {
    const l = label(["Chemistry", "Organic chemistry"], "Reactions", words("chem react"));
    expect(l.text).toBe("Chemistry › Organic chemistry › Reactions");
    expect(l.bold.map(([x, y]) => l.text.slice(x, y))).toEqual(["Chem", "chem", "React"]);
    expect(l.muted).toBe("Chemistry › Organic chemistry › ".length);
  });
  it("joins overlapping and touching matches", () => {
    expect(highlights("banana", ["ban", "nan", "na"])).toEqual([[0, 6]]);
  });
  it("marks an accented name by position in the text as drawn", () => {
    expect(highlights("Étude", words("etu")).map(([x, y]) => "Étude".slice(x, y))).toEqual(["Étu"]);
  });
  it("runs split a line into quiet and bold stretches", () => {
    expect(
      runs(label(["Chemistry"], "Reactions", ["chem"])).map(
        (r) => `${r.muted ? "m" : "-"}${r.bold ? "B" : "-"}:${r.text}`,
      ),
    ).toEqual(["mB:Chem", "m-:istry › ", "--:Reactions"]);
  });
});

describe("shortening", () => {
  const long = ["Pharmaceutical sciences", "Medicinal chemistry of natural products", "Reactions"];
  it("leaves a line that fits as it is", () => expect(shorten(["A", "B"], "Title", 90)).toEqual(["A", "B"]));
  it("cuts the middle parts first and never the title", () => {
    const out = shorten(long, "Substitution", 60);
    expect(out[0]).toBe("Pharmaceutical sciences");
    expect(out.join(" › ").length + 3 + "Substitution".length).toBeLessThanOrEqual(60);
    expect(out[1]!.endsWith("…")).toBe(true);
  });
  it("then makes the middle one …, then cuts the first", () => {
    const out = shorten(["Pharmaceutical sciences", "Medicinal chemistry", "Reactions", "More"], "Substitution", 30);
    expect(out[1]).toBe("…");
    expect(out.join("").length + out.length * 3 + "Substitution".length).toBeLessThanOrEqual(30);
    expect(out.length).toBe(2);
  });
});

describe("notes", () => {
  const card = (key: string, title: string, text: string, kind: "space" | "idea" = "idea") =>
    ({
      key,
      ref: kind === "space" ? "space" : { idea: key },
      kind,
      title,
      area: null,
      ready: false,
      note: { text, version: "absent", inherited: false, conflicts: [] },
    }) as never;
  const withNotes = searchItems(
    [chem, bio],
    folders,
    new Map([
      [
        s(1),
        [
          card(
            "space",
            "Space notebook",
            "# Organic chemistry\n\nRemember to ask about Grignard reagents, and the SN2 mechanism.",
            "space",
          ),
          card(i(101), "Substitution", "# Substitution\n\n"),
        ],
      ],
      [
        s(2),
        [
          card(
            i(201),
            "Organelles",
            "# Organelles\n\nThe mitochondria is the powerhouse of the cell — see also Substitution.",
          ),
        ],
      ],
    ]),
  );
  const notes = (q: string) =>
    search(withNotes, q)
      .find((x) => x.group === "Notes")
      ?.hits.map((h) => `${h.label.text} :: ${h.snippet?.text}`) ?? [];

  it("only notes with text beyond their title are findable, listed last, as Space › idea", () => {
    expect(notes("")).toEqual([
      "Chemistry › Organic chemistry › Space notebook :: Remember to ask about Grignard reagents, and the SN2 " +
        "mechanism.",
      "Biology › Organelles :: The mitochondria is the powerhouse of the cell — see also Substitution.",
    ]);
    expect(search(withNotes, "").map((x) => x.group)).toEqual(["Spaces", "Areas", "Ideas", "Notes"]);
  });
  it("is found by the words in its text, with a snippet around the match, and not by a name alone", () => {
    expect(notes("grignard")).toEqual([
      "Chemistry › Organic chemistry › Space notebook :: Remember to ask about Grignard reagents, and the SN2 " +
        "mechanism.",
    ]);
    // "Organelles" names the idea, so the Ideas group finds it; the note has no such word in its text.
    expect(notes("organelles")).toEqual([]);
    expect(notes("Substitution")).toEqual(["Biology › Organelles :: …of the cell — see also Substitution."]);
  });
  it(
    "a word of the name or path may join a word of the text, below a text-only match, and at " +
      "least one word must be in the text",
    () => {
      expect(notes("mitochondria biology")).toHaveLength(1);
      expect(notes("biology")).toEqual([]);
    },
  );
  it("the snippet starts near the match, cut with an ellipsis, and marks it", () => {
    const long = `${"word ".repeat(40)}needle ${"tail ".repeat(40)}`;
    const items = searchItems([chem], folders, new Map([[s(1), [card(i(101), "Substitution", `# S\n\n${long}`)]]]));
    const hit = search(items, "needle").find((x) => x.group === "Notes")!.hits[0]!;
    const snip = hit.snippet!;
    expect(snip.text.startsWith("…")).toBe(true);
    expect(snip.text.endsWith("…")).toBe(true);
    expect(snip.text.length).toBeLessThanOrEqual(104);
    expect(snip.bold.map(([a, b]) => snip.text.slice(a, b))).toEqual(["needle"]);
  });
  it(
    "a note whose idea's recall is due says so, as All notes covers it; read lately, or the " +
      "Space notebook, it is not",
    () => {
      const ready = (key: string, title: string, text: string, kind: "space" | "idea" = "idea") =>
        ({ ...(card(key, title, text, kind) as object), ready: true }) as never;
      const notes = new Map([
        [
          s(1),
          [
            ready("space", "Space notebook", "# N\n\nnotebook text", "space"),
            ready(i(101), "Substitution", "# S\n\nthe answer"),
            card(i(102), "Elimination", "# E\n\nnot due"),
          ],
        ],
      ]);
      const due = (read: boolean) =>
        Object.fromEntries(
          searchItems([chem], folders, notes, () => read)
            .filter((x) => x.group === "Notes")
            .map((x) => [x.title, x.due]),
        );
      expect(due(false)).toEqual({ "Space notebook": false, Substitution: true, Elimination: false });
      expect(due(true)).toEqual({ "Space notebook": false, Substitution: false, Elimination: false });
    },
  );
  it("choosing a note goes to its Space with that card", () => {
    expect(withNotes.find((x) => x.key === `note:${s(2)}:${i(201)}`)!.target).toEqual({ space: s(2), note: i(201) });
    expect(withNotes.find((x) => x.group === "Notes" && x.title === "Space notebook")!.target).toEqual({
      space: s(1),
      note: "space",
    });
  });
});

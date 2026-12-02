import { describe, expect, it } from "vitest";
import type { CardView } from "../../core";
import { pickerGroups } from "./picker";

const card = (
  key: string,
  kind: CardView["kind"],
  title: string,
  firstLine: string,
  area: string | null = null,
): CardView => ({
  key,
  kind,
  title,
  area,
  firstLine,
  text: "",
  inherited: false,
  edited: null,
  ready: false,
  save: "saved",
  elsewhere: null,
  copies: [],
});
const cards = [
  card("space", "space", "Space notebook", "plans"),
  card("a", "idea", "Dichotomy", "up to us", "Control"),
  card("r", "removed", "Notes from Old", "kept"),
];
const areas = [
  {
    title: "Control",
    ideas: [
      { id: "a", title: "Dichotomy" },
      { id: "b", title: "Premeditation" },
    ],
  },
  { title: "Virtue", ideas: [{ id: "c", title: "Courage" }] },
];

describe("the note picker's list", () => {
  it("is the notebook, the page's idea, every other idea under its area, then removed ideas' notes", () => {
    const groups = pickerGroups(cards, areas, "b", "");
    expect(groups.map((g) => [g.label, g.rows.map((r) => r.key)])).toEqual([
      ["Space", ["space"]],
      ["This idea", ["b"]],
      ["Control", ["a"]],
      ["Virtue", ["c"]],
      ["Removed ideas", ["r"]],
    ]);
    expect(groups[1]!.rows[0]).toEqual({ key: "b", title: "Premeditation", preview: "", exists: false });
    expect(groups[2]!.rows[0]).toEqual({ key: "a", title: "Dichotomy", preview: "up to us", exists: true });
  });
  it("finds by title, preview or area, and leaves out empty groups", () => {
    expect(pickerGroups(cards, areas, null, " VIRT").map((g) => g.label)).toEqual(["Virtue"]);
    expect(pickerGroups(cards, areas, null, "up to").flatMap((g) => g.rows.map((r) => r.key))).toEqual(["a"]);
    expect(pickerGroups(cards, areas, null, "zzz")).toEqual([]);
  });
  it("lists the ideas with a note from the cards while the Space is being read", () => {
    expect(pickerGroups(cards, null, null, "").map((g) => g.label)).toEqual(["Space", "Control", "Removed ideas"]);
  });
});

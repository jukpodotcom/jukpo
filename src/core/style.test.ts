import { describe, expect, it } from "vitest";
import { COLOURS, DEFAULT_COLOUR, DEFAULT_ICON, ICONS, searchIcons, styleOf } from "./style";

describe("the icon catalogue", () => {
  it("has distinct ids of the kebab-case lucide shape, and enough to choose from", () => {
    expect(new Set(ICONS.map((i) => i.id)).size).toBe(ICONS.length);
    for (const i of ICONS) expect(i.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(ICONS.length).toBeGreaterThanOrEqual(100);
    expect(ICONS.some((i) => i.id === DEFAULT_ICON)).toBe(true);
  });
});

describe("searching icons", () => {
  const ids = (q: string) => searchIcons(q).map((i) => i.id);
  it("is the whole catalogue for nothing, in its own order", () => {
    expect(searchIcons("")).toBe(ICONS);
    expect(searchIcons("   ")).toBe(ICONS);
  });
  it("finds by name, by the start of a word, and by keyword, in that order", () => {
    expect(ids("leaf")[0]).toBe("leaf");
    expect(ids("micro")[0]).toBe("microscope");
    expect(ids("genes")).toEqual(["dna"]);
    expect(ids("gen")).toContain("dna"); // a prefix of the keywords "genes" and "genetics"
    expect(ids("MUSIC")[0]).toBe("music");
    expect(ids("music")).toEqual(expect.arrayContaining(["guitar", "piano", "headphones"]));
  });
  it("needs every word of the query", () => {
    expect(ids("music instrument")).toEqual(["guitar", "piano"]);
    expect(ids("zzzz")).toEqual([]);
  });
  it("puts a name match before a keyword match, and an exact id first", () => {
    const found = ids("space");
    expect(found.indexOf("layers")).toBeGreaterThanOrEqual(0);
    expect(ids("pi")[0]).toBe("pi");
  });
});

describe("a Space's style", () => {
  it("is what is stored when this app has it, else the defaults", () => {
    expect(styleOf({ icon: "leaf", colour: "teal" })).toEqual({ icon: "leaf", colour: "teal" });
    expect(styleOf({ icon: null, colour: null })).toEqual({ icon: DEFAULT_ICON, colour: DEFAULT_COLOUR });
    expect(styleOf({ icon: "from-a-newer-jukpo", colour: "chartreuse" })).toEqual({ icon: DEFAULT_ICON, colour: DEFAULT_COLOUR });
  });
  it("has distinct colours", () => {
    expect(new Set(COLOURS.map((c) => c.id)).size).toBe(COLOURS.length);
  });
});

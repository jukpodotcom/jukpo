import { beforeAll, describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { chosenHue, chosenIcon, fallbackColour, newSpaceColour, colourOfHue, DEFAULT_HUE, hueOf, HUES, iconOf, icons, iconShortlist, whenIconsLoaded, NO_ICON, searchIcons, styleOf } from "./style";

beforeAll(() => whenIconsLoaded());

describe("the icon catalogue", () => {
  it("has distinct ids of the kebab-case lucide shape, and enough to choose from", () => {
    expect(new Set(icons().map((i) => i.id)).size).toBe(icons().length);
    for (const i of icons()) expect(i.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(icons().length).toBeGreaterThanOrEqual(100);
    expect(icons().some((i) => i.id === "layers")).toBe(true);
  });
});

describe("searching icons", () => {
  const ids = (q: string) => searchIcons(q).map((i) => i.id);
  it("is the whole catalogue for nothing, in its own order", () => {
    expect(searchIcons("")).toBe(icons());
    expect(searchIcons("   ")).toBe(icons());
  });
  it("finds by name, by the start of a word, and by tag, in that order", () => {
    expect(ids("leaf")[0]).toBe("leaf");
    expect(ids("micro")).toContain("microscope");
    expect(ids("sustainability")).toContain("leaf"); // a tag
    expect(ids("heredity")).toContain("dna");
    // A name comes before a tag: "guitar" the icon before icons only tagged with it.
    expect(ids("guitar")[0]).toBe("guitar");
    expect(ids("MUSIC")).toEqual(expect.arrayContaining(["guitar", "piano", "headphones"]));
  });
  it("needs every word of the query", () => {
    expect(ids("music instrument")).toEqual(expect.arrayContaining(["guitar", "piano"]));
    expect(ids("music instrument").length).toBeLessThan(ids("music").length);
    expect(ids("zzzz")).toEqual([]);
  });
  it("puts a name match before a keyword match, and an exact id first", () => {
    expect(ids("pi")[0]).toBe("pi");
    // "copies" is only a tag of layers; "layers" is a name: asking for the name finds it first.
    expect(ids("layers")[0]).toBe("layers");
    expect(ids("copies")).toContain("layers");
  });
});

describe("a Space's style", () => {
  it("is what is stored when this app has it, else the defaults", () => {
    expect(styleOf({ icon: "leaf", colour: "hue:180" })).toEqual({ icon: "leaf", colour: "hue:180", hue: 180 });
    expect(styleOf({ icon: null, colour: null })).toEqual({ icon: null, colour: `hue:${DEFAULT_HUE}`, hue: DEFAULT_HUE });
    expect(styleOf({ icon: "from-a-newer-jukpo", colour: "chartreuse" })).toEqual({ icon: null, colour: `hue:${DEFAULT_HUE}`, hue: DEFAULT_HUE });
  });
});

describe("a Space's colour is a hue", () => {
  it("has 36 hues, one every 10 degrees from the top of the ring", () => {
    expect(HUES).toHaveLength(36);
    expect(HUES[0]).toBe(0);
    expect(HUES[35]).toBe(350);
    for (const h of HUES) expect(hueOf(colourOfHue(h))).toBe(h);
  });
  it("reads the eight named colours of an earlier version as their nearest hue, without rewriting them", () => {
    expect(hueOf("sage")).toBe(DEFAULT_HUE);
    expect(["peach", "sky", "lilac", "rose", "amber", "teal", "stone"].map(hueOf)).toEqual([20, 210, 260, 340, 40, 180, 50]);
  });
  it("rounds a hue between the steps, and never fails: anything else is the default hue", () => {
    expect(hueOf("hue:124")).toBe(120);
    expect(hueOf("hue:125")).toBe(130);
    expect(hueOf("hue:355")).toBe(0);
    for (const odd of ["hue:360", "hue:-10", "hue:", "hue:abc", "hue:12.5", "HUE:120", "#ff0000", "", "chartreuse", null, undefined]) expect(hueOf(odd)).toBe(DEFAULT_HUE);
  });
  it("turns any number of degrees into a stored hue", () => {
    expect(colourOfHue(-10)).toBe("hue:350");
    expect(colourOfHue(364)).toBe("hue:0");
    expect(colourOfHue(87)).toBe("hue:90");
  });
});

describe("the stored icon", () => {
  it("is a catalogue name, or no icon: nothing, \"none\" and anything unknown are no icon", () => {
    expect(iconOf("leaf")).toBe("leaf");
    expect(iconOf(NO_ICON)).toBeNull();
    expect(iconOf(null)).toBeNull();
    expect(iconOf("from-a-newer-jukpo")).toBeNull();
    expect(iconOf("music")).toBe("eighth-notes"); // a name an earlier catalogue used (a note, as it was)
  });
  it("is the whole of Lucide's range, with its tags", () => {
    expect(icons().length).toBeGreaterThan(1500);
    expect(searchIcons("sustainability").map((i) => i.id)).toContain("leaf");
  });
});

describe("the icon shortlist", () => {
  it("finds candidates by a name part, a name start or a tag, best first, at most the limit", () => {
    const list = iconShortlist("how do vaccines train the immune system");
    expect(list.length).toBeGreaterThan(0);
    expect(list.length).toBeLessThanOrEqual(40);
    expect(iconShortlist("the leaf and the guitar", 5)).toEqual(expect.arrayContaining(["leaf", "guitar"]));
    expect(iconShortlist("photosynthesis plants")[0]).toBeDefined();
  });
  it("is empty for words that mean nothing to the catalogue, and treats a plural as its singular", () => {
    expect(iconShortlist("")).toEqual([]);
    expect(iconShortlist("the and for")).toEqual([]);
    expect(iconShortlist("zzqx")).toEqual([]);
    expect(iconShortlist("guitars")).toContain("guitar");
  });
  it("is the same for the same words", () => {
    expect(iconShortlist("organic chemistry")).toEqual(iconShortlist("organic chemistry"));
  });
});

describe("a model's choice of icon", () => {
  it("is kept only when it was one of the candidates and is in the catalogue", () => {
    expect(chosenIcon("leaf", ["leaf", "sprout"])).toBe("leaf");
    expect(chosenIcon("  Leaf ", ["leaf"])).toBe("leaf");
    expect(chosenIcon("sprout", ["leaf"])).toBeNull();
    expect(chosenIcon("not-an-icon", ["not-an-icon"])).toBeNull();
    expect(chosenIcon(42, ["leaf"])).toBeNull();
    expect(chosenIcon(null, ["leaf"])).toBeNull();
  });
});

describe("a model's choice of hue", () => {
  it("is kept only as a step of the ring, as a number or a numeral", () => {
    expect(chosenHue(150)).toBe(150);
    expect(chosenHue("210")).toBe(210);
    expect(chosenHue(0)).toBe(0);
    for (const bad of [155, 360, -10, 1.5, "blue", "hue:20", null, undefined, {}, NaN]) expect(chosenHue(bad)).toBeNull();
  });
});

describe("the colour of a new Space the model did not colour", () => {
  const random = () => fakePort().random;
  it("is a hue no live Space uses while one is free, and the least used after", () => {
    const all = HUES.map(colourOfHue);
    const left = all.filter((c) => c !== "hue:90");
    expect(newSpaceColour(left, random())).toBe("hue:90");
    // Every hue used once but one used twice: never the twice-used one.
    for (let i = 0; i < 30; i++) expect(newSpaceColour([...all, "hue:90"], fakePort({}, { seed: i }).random)).not.toBe("hue:90");
  });
  it("breaks ties with the random source: the same bytes, the same pick; other bytes reach other hues", () => {
    expect(newSpaceColour([], fakePort({}, { seed: 3 }).random)).toBe(newSpaceColour([], fakePort({}, { seed: 3 }).random));
    const seen = new Set(Array.from({ length: 40 }, (_, i) => newSpaceColour([], fakePort({}, { seed: i }).random)));
    expect(seen.size).toBeGreaterThan(5);
  });
  it("counts a colour by its hue, ignores spaces with none, and never fails", () => {
    expect(newSpaceColour(["sage", null, "hue:133"], random())).not.toBe("hue:130");
    expect(HUES.map(colourOfHue)).toContain(newSpaceColour(["junk"], random()));
  });
});

describe("the colour of a Space that was never coloured", () => {
  it("is fixed by its id, and differs between ids", () => {
    expect(fallbackColour("s_aaaaaaaaaaaa")).toBe(fallbackColour("s_aaaaaaaaaaaa"));
    expect(new Set(Array.from({ length: 30 }, (_, i) => fallbackColour(`s_${String(i).padStart(12, "0")}`))).size).toBeGreaterThan(10);
  });
});

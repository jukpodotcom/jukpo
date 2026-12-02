import { describe, expect, it } from "vitest";
import { colourOfHue, DEFAULT_HUE, fallbackColour, hueOf, HUES } from "./colour";

describe("a Space's colour is a hue", () => {
  it("has 36 hues, one every 10 degrees from the top of the ring", () => {
    expect(HUES).toHaveLength(36);
    expect(HUES[0]).toBe(0);
    expect(HUES[35]).toBe(350);
    for (const h of HUES) expect(hueOf(colourOfHue(h))).toBe(h);
  });
  it("reads the eight named colours of an earlier version as their nearest hue, without rewriting them", () => {
    expect(hueOf("sage")).toBe(DEFAULT_HUE);
    expect(["peach", "sky", "lilac", "rose", "amber", "teal", "stone"].map(hueOf)).toEqual([
      20, 210, 260, 340, 40, 180, 50,
    ]);
  });
  it("rounds a hue between the steps, and never fails: anything else is the default hue", () => {
    expect(hueOf("hue:124")).toBe(120);
    expect(hueOf("hue:125")).toBe(130);
    expect(hueOf("hue:355")).toBe(0);
    for (const odd of [
      "hue:360",
      "hue:-10",
      "hue:",
      "hue:abc",
      "hue:12.5",
      "HUE:120",
      "#ff0000",
      "",
      "chartreuse",
      null,
      undefined,
    ])
      expect(hueOf(odd)).toBe(DEFAULT_HUE);
  });
  it("turns any number of degrees into a stored hue", () => {
    expect(colourOfHue(-10)).toBe("hue:350");
    expect(colourOfHue(364)).toBe("hue:0");
    expect(colourOfHue(87)).toBe("hue:90");
  });
});

describe("the colour of a Space that was never coloured", () => {
  it("is fixed by its id, and differs between ids", () => {
    expect(fallbackColour("s_aaaaaaaaaaaa")).toBe(fallbackColour("s_aaaaaaaaaaaa"));
    expect(
      new Set(Array.from({ length: 30 }, (_, i) => fallbackColour(`s_${String(i).padStart(12, "0")}`))).size,
    ).toBeGreaterThan(10);
  });
});

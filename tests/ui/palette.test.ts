/**
 * The Space colours: all 36 hues, in both themes, against the spec's contrast. A hue is drawn
 * `oklch(var(--hue-l) var(--hue-c) <degrees>)` (the UI's one place for that is style/SpaceTile.tsx),
 * with a lightness and chroma per theme in theme.css, so the check converts that to sRGB (clipping
 * what the display cannot show, as a browser does) and measures it on the grounds it is drawn on.
 * Graphite: at least 7.4:1 on the card. Paper: at least 3.98:1 on the sidebar's ground and 4.67:1 on the card.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HUES } from "../../src/core/record/colour";

const css = readFileSync(new URL("../../src/ui/theme.css", import.meta.url), "utf8");

/** The value of `--name` in the block that starts at `selector`. */
function variable(selector: string, name: string): string {
  const block = css.slice(css.indexOf(selector));
  const hit = new RegExp(`${name}:\\s*([^;]+);`).exec(block.slice(0, block.indexOf("\n}")));
  if (!hit) throw new Error(`${name} is not in ${selector}`);
  return hit[1]!.trim();
}

const clip = (v: number) => Math.min(1, Math.max(0, v));
const linear = (hex: string) =>
  [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
const luminance = (rgb: number[]) => 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** OKLCH to linear sRGB, each channel clipped to what sRGB can show. */
function oklch(l: number, c: number, hue: number): number[] {
  const a = c * Math.cos((hue * Math.PI) / 180);
  const b = c * Math.sin((hue * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ].map(clip);
}

const THEMES = [
  { name: "Graphite", selector: ':root,\n:root[data-theme="dark"]', needs: [["--card", 7.4]] },
  {
    name: "Paper",
    selector: ':root[data-theme="light"]',
    needs: [
      ["--surface", 3.98],
      ["--card", 4.67],
    ],
  },
] as const;

describe("the Space hues", () => {
  it("are 36, one every 10 degrees", () => {
    expect(HUES).toHaveLength(36);
  });
  // A hue is also text: the letter on its own tile (an 8% tint of itself on the card) and the "Activity · this space"
  // label on the page.
  for (const t of THEMES) {
    it(`reads as text (4.5:1) on its own 8% tint over the card and on the page in ${t.name}`, () => {
      const l = Number(variable(t.selector, "--hue-l"));
      const c = Number(variable(t.selector, "--hue-c"));
      const card = linear(variable(t.selector, "--card"));
      const page = luminance(linear(variable(t.selector, "--page")));
      for (const hue of HUES) {
        const rgb = oklch(l, c, hue);
        const tint = card.map((v, i) => v * 0.92 + rgb[i]! * 0.08);
        expect(contrast(luminance(rgb), luminance(tint)), `hue ${hue} on its tint`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(luminance(rgb), page), `hue ${hue} on the page`).toBeGreaterThanOrEqual(4.5);
      }
    });
    it(`all keep the contrast the spec gives in ${t.name}`, () => {
      const l = Number(variable(t.selector, "--hue-l"));
      const c = Number(variable(t.selector, "--hue-c"));
      for (const hue of HUES) {
        const y = luminance(oklch(l, c, hue));
        for (const [ground, least] of t.needs)
          expect(
            contrast(y, luminance(linear(variable(t.selector, ground)))),
            `hue ${hue} on ${ground}`,
          ).toBeGreaterThanOrEqual(least);
      }
    });
    it(`are told apart in ${t.name}: neighbours differ`, () => {
      const l = Number(variable(t.selector, "--hue-l"));
      const c = Number(variable(t.selector, "--hue-c"));
      const rgb = HUES.map((h) =>
        oklch(l, c, h)
          .map((v) => Math.round(v * 255))
          .join(),
      );
      expect(new Set(rgb).size).toBe(HUES.length);
    });
  }
});

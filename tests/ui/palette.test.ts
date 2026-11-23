import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COLOURS } from "../../src/core/style";

const css = readFileSync(new URL("../../src/ui/theme.css", import.meta.url), "utf8");

/** The value of `--name` in the block that starts at `selector`. */
function variable(selector: string, name: string): string {
  const block = css.slice(css.indexOf(selector));
  const hit = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block.slice(0, block.indexOf("}")));
  if (!hit) throw new Error(`${name} is not in ${selector}`);
  return hit[1]!;
}

const channel = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string) => 0.2126 * channel(parseInt(hex.slice(1, 3), 16)) + 0.7152 * channel(parseInt(hex.slice(3, 5), 16)) + 0.0722 * channel(parseInt(hex.slice(5, 7), 16));
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("the Space colours", () => {
  for (const [theme, selector] of [["Graphite", ':root,\n:root[data-theme="dark"]'], ["Paper", ':root[data-theme="light"]']] as const) {
    it(`are at least 3:1 on the canvas and the panel in ${theme}, and all different`, () => {
      const seen = new Set<string>();
      for (const { id } of COLOURS) {
        const colour = variable(selector, `--space-${id}`);
        expect(contrast(colour, variable(selector, "--canvas")), `${id} on the canvas`).toBeGreaterThanOrEqual(3);
        expect(contrast(colour, variable(selector, "--panel")), `${id} on the panel`).toBeGreaterThanOrEqual(3);
        seen.add(colour);
      }
      expect(seen.size).toBe(COLOURS.length);
    });
  }
});

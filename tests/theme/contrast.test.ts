/**
 * The theme's colours keep their contrast promises in both themes, read from
 * the one theme file itself so a changed value is caught: text tiers ≥ 4.5:1 on
 * the surfaces they sit on, a field's edge and the Space colours ≥ 3:1, the
 * focus ring ≥ 3:1 on the page and the card. (The 36 Space hues are in tests/ui/palette.test.ts.)
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../../src/ui/theme.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf("\n}", start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6,8})/g)) out[m[1]!] = m[2]!;
  return out;
}

const dark = { ...block(':root,\n:root[data-theme="dark"]') };
const light = { ...dark, ...block(':root[data-theme="light"]') };

const lum = (hex: string) => {
  const c = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

describe.each([
  ["Graphite", dark],
  ["Paper", light],
] as const)("%s", (_name, t) => {
  it("text tiers read on every surface they sit on (≥ 4.5:1)", () => {
    for (const surface of ["surface", "page", "card", "recessed", "canvas"] as const) {
      for (const text of ["ink", "soft", "faint"] as const)
        expect(ratio(t[text]!, t[surface]!), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const surface of ["page", "card"] as const) {
      expect(ratio(t["sage-ink"]!, t[surface]!), `sage text on ${surface}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t["danger"]!, t[surface]!), `danger text on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio(t["primary-ink"]!, t["primary"]!)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(t["danger-ink"]!, t["danger"]!)).toBeGreaterThanOrEqual(4.5);
  });
  it("a control's edge and the keyboard ring are visible (≥ 3:1)", () => {
    for (const surface of ["page", "card"] as const) {
      expect(ratio(t["edge"]!, t[surface]!), `edge on ${surface}`).toBeGreaterThanOrEqual(3);
      expect(ratio(t["focus"]!, t[surface]!), `ring on ${surface}`).toBeGreaterThanOrEqual(3);
    }
  });
});

/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { MAX_TEX, OPTIONS, loadKatex } from "../../src/ui/content/katex";

const draw = async (tex: string) => (await loadKatex()).renderToString(tex, { ...OPTIONS, displayMode: false });

describe("chemistry in maths (mhchem)", () => {
  it("draws \\ce reactions, charges, states and isotopes and \\pu quantities", async () => {
    for (const tex of [
      "\\ce{2H2 + O2 -> 2H2O}",
      "\\ce{SO4^2-}",
      "\\ce{Fe^3+ + e- <=> Fe^2+}",
      "\\ce{CaCO3(s) ->[\\Delta] CaO + CO2 ^}",
      "\\ce{^{14}_{6}C}",
      "\\pu{1.5 mol/L}",
      "\\ce{A ->[light] B}",
    ]) {
      const html = await draw(tex);
      expect(html, tex).toContain('class="katex"');
      expect(html, tex).not.toContain("katex-error");
    }
  });
  it("a broken \\ce shows its source in KaTeX's quiet error, and does not throw", async () => {
    const html = await draw("\\ce{-> -> {{ \\frac}");
    expect(html).toContain("katex-error");
  });
  it("runs nothing and links nothing, however a formula tries", async () => {
    for (const tex of [
      "\\ce{\\href{javascript:alert(1)}{x}}",
      "\\ce{\\url{https://e.com}}",
      "\\ce{\\includegraphics{https://e.com/x.png}}",
      "\\ce{\\htmlClass{x}{y}}",
      "\\ce{\\htmlId{x}{y}}",
      "\\ce{\\htmlStyle{color:red}{y}}",
      "\\ce{\\htmlData{a=b}{y}}",
      "\\pu{\\href{javascript:alert(1)}{1 mol}}",
      "\\ce{\\def\\x{\\x\\x}\\x}",
    ]) {
      const html = (await draw(tex)).replace(/<annotation[\s\S]*?<\/annotation>/, "");
      expect(html, tex).not.toMatch(/<a |href=|<img|<script|onerror|href=|class="x"|id="x"|style="color:red"/);
    }
  });
  it(
    "keeps the limits: an " +
      "expansion bomb " +
      "is refused, and " +
      "a long formula is for the " +
      "caller to show as source",
    async () => {
      expect(await draw("\\def\\a{\\a\\a}\\ce{\\a}")).toContain("katex-error");
      expect(MAX_TEX).toBe(2000);
    },
  );
});

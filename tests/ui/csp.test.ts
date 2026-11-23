import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("the page's content security policy", () => {
  it("stays, and allows no remote source, script or eval: it is the second wall behind the renderer's", () => {
    const html = readFileSync("src/ui/index.html", "utf8");
    const policy = /Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? "";
    expect(policy).toContain("default-src 'self'");
    expect(policy).not.toMatch(/https?:|unsafe-eval|script-src[^;]*unsafe-inline|\*/);
  });
});

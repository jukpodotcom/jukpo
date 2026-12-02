/**
 * Proves the core's no-platform rule is airtight: each probe is a small file
 * that tries to reach the platform one way, and each must be rejected by the
 * core's ESLint rules or by the core-only TypeScript program (ES2023, no DOM,
 * no Node types). The clean probe must pass both, so the test cannot pass by
 * rejecting everything. Add a probe whenever someone finds a new way in.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ESLint } from "eslint";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const probesDir = resolve(__dirname, "probes");
const root = resolve(__dirname, "../..");
const probes = readdirSync(probesDir)
  .filter((f) => f.endsWith(".ts"))
  .map((f) => f.slice(0, -3));

const eslint = new ESLint({ cwd: root, overrideConfigFile: join(root, "eslint.config.mjs"), ignore: false });

async function lintErrors(name: string): Promise<number> {
  const code = readFileSync(join(probesDir, `${name}.ts`), "utf8").replaceAll("../../../src/core/", "./");
  const [result] = await eslint.lintText(code, { filePath: join(root, "src/core", `__probe_${name}.ts`) });
  return result?.errorCount ?? 0;
}

function typeErrors(name: string): number {
  const configPath = join(root, "tsconfig.core.json");
  const parsed = ts.parseJsonConfigFileContent(
    ts.readConfigFile(configPath, ts.sys.readFile).config,
    ts.sys,
    dirname(configPath),
  );
  const program = ts.createProgram([join(probesDir, `${name}.ts`)], parsed.options);
  return ts.getPreEmitDiagnostics(program).filter((d) => d.category === ts.DiagnosticCategory.Error).length;
}

describe("the core cannot reach the platform", () => {
  it.each(probes.filter((p) => p !== "clean"))("rejects probe: %s", async (name) => {
    expect((await lintErrors(name)) + typeErrors(name)).toBeGreaterThan(0);
  });

  it("accepts the clean probe", async () => {
    expect(await lintErrors("clean")).toBe(0);
    expect(typeErrors("clean")).toBe(0);
  });
});

/**
 * Proves the UI's import rule: a file in src/ui reaches the core only through its index, types
 * included; a deep path into a core folder is refused, and the index itself is accepted, so the test
 * cannot pass by refusing everything.
 */
import { join, resolve } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const eslint = new ESLint({ cwd: root, overrideConfigFile: join(root, "eslint.config.mjs"), ignore: false });

async function errors(code: string, file = "src/ui/screens/settings/__probe.ts"): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath: join(root, file) });
  return result?.messages.filter((m) => m.ruleId === "no-restricted-imports").length ?? 0;
}

describe("the UI reaches the core only through its index", () => {
  it.each([
    [
      "a value",
      "import { DEFAULT_WORK_SETTINGS } from " +
        '"../../../core/models/model-work-settings";\n' +
        "export const x = DEFAULT_WORK_SETTINGS;",
    ],
    ["a type", 'import type { Port } from "../../../core/port";\nexport type X = Port;'],
    ["a re-export", 'export { createCore } from "../../../core/index";'],
  ])("refuses a deep import of %s", async (_, code) => {
    expect(await errors(code)).toBeGreaterThan(0);
  });

  it("accepts the index", async () => {
    expect(
      await errors(
        "import { createCore, type " +
          'Port } from "../../../core";\n' +
          "export const x: [typeof " +
          "createCore, Port?] " +
          "= [createCore];",
      ),
    ).toBe(0);
  });
});

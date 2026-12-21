import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const eslint = new ESLint({ cwd: root });

async function lintRules(
  code: string,
  workspace: "core" | "server" | "app",
  file = "src/probe.ts",
): Promise<(string | null)[]> {
  const results = await eslint.lintText(code, { filePath: path.join(root, workspace, file) });
  return results.flatMap((result) => result.messages.map((message) => message.ruleId));
}

function coreTypeErrors(code: string): string[] {
  const configPath = path.join(root, "core/tsconfig.json");
  const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, path.dirname(configPath));
  const probe = path.join(root, "core/src/probe.ts");
  const host = ts.createCompilerHost(options);
  const readSourceFile = host.getSourceFile;
  host.getSourceFile = (fileName, languageVersion, ...rest) =>
    fileName === probe
      ? ts.createSourceFile(fileName, code, languageVersion)
      : readSourceFile(fileName, languageVersion, ...rest);
  const program = ts.createProgram([probe], options, host);
  return ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}

const nonNull = "export const a = [1][0]!;";
const typeAssertion = "declare const y: unknown;\nexport const b = y as string;";

describe("lint rules", () => {
  it.each(["core", "server", "app"] as const)("rejects non-null and type assertions in %s", async (workspace) => {
    expect(await lintRules(nonNull, workspace)).toEqual(["@typescript-eslint/no-non-null-assertion"]);
    expect(await lintRules(typeAssertion, workspace)).toEqual(["@typescript-eslint/consistent-type-assertions"]);
  });

  it("rejects non-null and type assertions in Svelte components", async () => {
    const component = (code: string) => `<script lang="ts">\n${code}\n</script>\n`;
    const lintComponent = (code: string) => lintRules(component(code), "app", "src/renderer/Probe.svelte");

    expect(await lintComponent(nonNull)).toEqual(["@typescript-eslint/no-non-null-assertion"]);
    expect(await lintComponent(typeAssertion)).toEqual(["@typescript-eslint/consistent-type-assertions"]);
  });

  it.each(["export const n = 1;", "export const c = [1, 2] as const;"])("accepts `%s` in core", async (code) => {
    expect(await lintRules(code, "core")).toEqual([]);
  });

  it.each([
    "node:fs",
    "fs",
    "electron",
    "@capacitor/core",
    "@capacitor-community/sqlite",
    "@aparajita/capacitor-secure-storage",
    "svelte",
    "@jukpo/app",
    "@jukpo/server",
  ])("rejects importing %s in core", async (specifier) => {
    expect(await lintRules(`import "${specifier}";`, "core")).toEqual(["@typescript-eslint/no-restricted-imports"]);
  });

  it("rejects dynamic import in core", async () => {
    expect(await lintRules('export const m = import("./m");', "core")).toEqual(["no-restricted-syntax"]);
  });

  it.each([
    "node:fs",
    "fs",
    "electron",
    "@capacitor/core",
    "@capacitor-community/sqlite",
    "@aparajita/capacitor-secure-storage",
    "svelte",
    "@jukpo/server",
    "../renderer/App.svelte",
    "../desktop/main",
    "../mobile/index",
  ])("rejects importing %s in app/src/client", async (specifier) => {
    expect(await lintRules(`import "${specifier}";`, "app", "src/client/probe.ts")).toEqual([
      "@typescript-eslint/no-restricted-imports",
    ]);
  });

  it.each(["@jukpo/core", "./store"])("allows importing %s in app/src/client", async (specifier) => {
    expect(await lintRules(`import "${specifier}";`, "app", "src/client/probe.ts")).toEqual([]);
  });

  it.each(["../renderer/App.svelte", "../mobile/index"])(
    "rejects importing %s in app/src/desktop",
    async (specifier) => {
      expect(await lintRules(`import "${specifier}";`, "app", "src/desktop/probe.ts")).toEqual([
        "@typescript-eslint/no-restricted-imports",
      ]);
    },
  );

  it.each([
    "node:fs",
    "electron",
    "@capacitor/core",
    "@aparajita/capacitor-secure-storage",
    "../desktop/main",
    "../mobile/bridge",
    "../client",
    "../client/store",
    "../client/auth-client",
    "../client/sessions",
  ])("rejects importing %s in app/src/renderer", async (specifier) => {
    expect(await lintRules(`import "${specifier}";`, "app", "src/renderer/probe.ts")).toEqual([
      "@typescript-eslint/no-restricted-imports",
    ]);
  });

  it.each(["node:fs", "electron", "../client/store"])("allows importing %s in app/src/desktop", async (specifier) => {
    expect(await lintRules(`import "${specifier}";`, "app", "src/desktop/probe.ts")).toEqual([]);
  });

  it.each(["../renderer/App.svelte", "../desktop/main"])(
    "rejects importing %s in app/src/mobile",
    async (specifier) => {
      expect(await lintRules(`import "${specifier}";`, "app", "src/mobile/probe.ts")).toEqual([
        "@typescript-eslint/no-restricted-imports",
      ]);
    },
  );

  it.each(["@capacitor/core", "../client/store"])("allows importing %s in app/src/mobile", async (specifier) => {
    expect(await lintRules(`import "${specifier}";`, "app", "src/mobile/probe.ts")).toEqual([]);
  });

  it.each(["node:fs", "electron", "./renderer/App.svelte", "./desktop/main", "./mobile/index"])(
    "rejects importing %s in app/src shared modules",
    async (specifier) => {
      expect(await lintRules(`import "${specifier}";`, "app", "src/bridge.ts")).toEqual([
        "@typescript-eslint/no-restricted-imports",
      ]);
      expect(await lintRules(`import "${specifier}";`, "app", "src/server-address.ts")).toEqual([
        "@typescript-eslint/no-restricted-imports",
      ]);
    },
  );

  it.each(["window", "document", "localStorage"])(
    "rejects DOM global %s in app/src/client and app/src shared modules",
    async (globalName) => {
      expect(await lintRules(`export const g = ${globalName};`, "app", "src/client/probe.ts")).toContain(
        "no-restricted-globals",
      );
      expect(await lintRules(`export const g = ${globalName};`, "app", "src/server-address.ts")).toContain(
        "no-restricted-globals",
      );
    },
  );

  it("rejects dynamic import() in app/src/client, app/src/renderer, and app/src shared modules", async () => {
    expect(await lintRules('export const p = import("./x");', "app", "src/client/probe.ts")).toEqual([
      "no-restricted-syntax",
    ]);
    expect(await lintRules('export const p = import("./x");', "app", "src/renderer/probe.ts")).toEqual([
      "no-restricted-syntax",
    ]);
    expect(await lintRules('export const p = import("./x");', "app", "src/bridge.ts")).toEqual([
      "no-restricted-syntax",
    ]);
  });

  it("allows only Mermaid to load lazily in app/src/renderer", async () => {
    expect(await lintRules('export const p = import("mermaid");', "app", "src/renderer/probe.ts")).toEqual([]);
    expect(await lintRules('export const p = import("mermaid");', "app", "src/client/probe.ts")).toEqual([
      "no-restricted-syntax",
    ]);
    expect(await lintRules('export const p = import("electron");', "app", "src/renderer/probe.ts")).toEqual([
      "no-restricted-syntax",
    ]);
  });

  it.each(["@jukpo/core", "./client/types"])("allows importing %s in app/src/bridge.ts", async (specifier) => {
    expect(await lintRules(`import "${specifier}";`, "app", "src/bridge.ts")).toEqual([]);
  });
});

describe("core typecheck", () => {
  it("accepts plain TypeScript", () => {
    expect(coreTypeErrors("export const n = Math.max(1, 2);")).toEqual([]);
  });

  it.each(["document", "process"])("rejects the %s global", (name) => {
    expect(coreTypeErrors(`export const g = ${name};`).join("\n")).toContain(`'${name}'`);
  });
});

// Prettier wraps code at its printWidth but never reflows comments, strings, or template literals.
const maxLineLength = printWidth(JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")));

function printWidth(manifest: unknown): number {
  const prettier: unknown =
    typeof manifest === "object" && manifest !== null ? Reflect.get(manifest, "prettier") : null;
  const width: unknown = typeof prettier === "object" && prettier !== null ? Reflect.get(prettier, "printWidth") : null;
  if (typeof width !== "number") throw new Error("package.json must set prettier.printWidth.");
  return width;
}
// SVG path data has no natural break points: a line holding only a `d="..."` attribute or a (keyed) path string.
const svgPathLine = /^(?:d=|[\w$-]+:\s*)?"[Mm][MmLlHhVvCcSsQqTtAaZz\d\s.,-]*"[,;]?$/;

describe("line length", () => {
  it(`keeps every .ts, .svelte, .js, and .css line within ${maxLineLength} characters, except SVG path data`, () => {
    const files = execFileSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "*.ts", "*.svelte", "*.js", "*.css"],
      { cwd: root, encoding: "utf8" },
    )
      .split("\0")
      .filter((file) => file !== "" && existsSync(path.join(root, file)));
    const tooLong = files.flatMap((file) =>
      readFileSync(path.join(root, file), "utf8")
        .split(/\r?\n/)
        .flatMap((line, index) =>
          line.length > maxLineLength && !svgPathLine.test(line.trim())
            ? [`${file}:${index + 1} (${line.length})`]
            : [],
        ),
    );
    expect(tooLong).toEqual([]);
  });
});

import { builtinModules } from "node:module";
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import svelte from "eslint-plugin-svelte";
import tseslint from "typescript-eslint";

const coreMessage = "core must run on every platform; put platform code in app or server.";
const rendererImportMessage =
  "main, preload, and bridge may not import from renderer; move shared code to core or shared.";
const nodeBuiltins = builtinModules.flatMap((name) => (name.startsWith("node:") ? [name] : [name, `node:${name}`]));
const platformPackages = [
  "electron",
  "electron/*",
  "svelte",
  "svelte/*",
  "@jukpo/app",
  "@jukpo/app/*",
  "@jukpo/server",
  "@jukpo/server/*",
];

export default defineConfig(
  globalIgnores(["app/out/", "app/test-results/", "app/playwright-report/", "server/dist/"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  svelte.configs.recommended,
  {
    files: ["**/*.svelte", "**/*.svelte.ts"],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
    rules: { "no-undef": "off" },
  },
  {
    rules: {
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/consistent-type-assertions": ["error", { assertionStyle: "never" }],
    },
  },
  {
    files: ["core/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: nodeBuiltins.map((name) => ({ name, message: coreMessage })),
          patterns: [{ group: platformPackages, message: coreMessage }],
        },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "ImportExpression", message: "Use a static import in core so the platform rule can check it." },
      ],
    },
  },
  {
    files: ["app/src/main/**", "app/src/preload/**", "app/src/bridge.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [{ group: ["**/renderer", "**/renderer/**"], message: rendererImportMessage }],
        },
      ],
    },
  },
);

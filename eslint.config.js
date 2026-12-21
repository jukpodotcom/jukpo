import { builtinModules } from "node:module";
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import svelte from "eslint-plugin-svelte";
import tseslint from "typescript-eslint";

const coreMessage = "core must run on every platform; put platform code in app or server.";
const clientMessage = "app/src/client must stay platform-free; pass platform capabilities through port interfaces.";
const desktopImportMessage = "desktop shell may not import from renderer or mobile.";
const mobileImportMessage = "mobile shell may not import from renderer or desktop.";
const rendererImportMessage = "renderer UI must talk only to Bridge, not platform shells or client internals.";
const bridgeImportMessage =
  "app/src shared contracts must stay platform-free and never import from renderer, desktop, or mobile.";
const domGlobals = ["window", "document", "localStorage", "sessionStorage", "navigator"];
const nodeBuiltins = builtinModules.flatMap((name) => (name.startsWith("node:") ? [name] : [name, `node:${name}`]));
const platformPackages = [
  "electron",
  "electron/*",
  "@capacitor/*",
  "@capacitor-community/*",
  "@aparajita/*",
  "svelte",
  "svelte/*",
  "@jukpo/app",
  "@jukpo/app/*",
  "@jukpo/server",
  "@jukpo/server/*",
];

export default defineConfig(
  globalIgnores([
    "app/out/",
    "app/dist/",
    "app/ios/",
    "app/android/",
    "app/test-results/",
    "app/playwright-report/",
    "server/dist/",
  ]),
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
    files: ["app/src/client/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: nodeBuiltins.map((name) => ({ name, message: clientMessage })),
          patterns: [
            {
              group: [
                ...platformPackages,
                "**/renderer",
                "**/renderer/**",
                "**/desktop",
                "**/desktop/**",
                "**/mobile",
                "**/mobile/**",
              ],
              message: clientMessage,
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportExpression",
          message: "Use a static import in app/src/client so the platform rule can check it.",
        },
      ],
      "no-restricted-globals": [
        "error",
        ...domGlobals.map((name) => ({
          name,
          message: clientMessage,
        })),
      ],
    },
  },
  {
    files: ["app/src/desktop/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["**/renderer", "**/renderer/**", "**/mobile", "**/mobile/**"], message: desktopImportMessage },
          ],
        },
      ],
    },
  },
  {
    files: ["app/src/renderer/**"],
    ignores: ["app/src/renderer/mobile-bridge.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: nodeBuiltins.map((name) => ({ name, message: rendererImportMessage })),
          patterns: [
            {
              group: [
                "electron",
                "electron/*",
                "@capacitor/*",
                "@capacitor-community/*",
                "@aparajita/*",
                "@jukpo/server",
                "@jukpo/server/*",
                "**/desktop",
                "**/desktop/**",
                "**/mobile",
                "**/mobile/**",
                "**/client",
                "**/client/**",
              ],
              message: rendererImportMessage,
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        // Mermaid, a large library no boundary forbids, loads only once a Page shows a diagram.
        {
          selector: "ImportExpression:not([source.value='mermaid'])",
          message: "Use a static import in app/src/renderer so the boundary rule can check it.",
        },
      ],
    },
  },
  {
    files: ["app/src/mobile/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["**/renderer", "**/renderer/**", "**/desktop", "**/desktop/**"], message: mobileImportMessage },
          ],
        },
      ],
    },
  },
  {
    files: ["app/e2e/**"],
    rules: { "no-empty-pattern": "off" },
  },
  {
    files: ["app/src/*.ts"],
    ignores: ["app/src/*.test.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: nodeBuiltins.map((name) => ({ name, message: bridgeImportMessage })),
          patterns: [
            {
              group: [
                ...platformPackages,
                "**/renderer",
                "**/renderer/**",
                "**/desktop",
                "**/desktop/**",
                "**/mobile",
                "**/mobile/**",
              ],
              message: bridgeImportMessage,
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportExpression",
          message: "Use a static import in app/src shared modules so the boundary rule can check it.",
        },
      ],
      "no-restricted-globals": [
        "error",
        ...domGlobals.map((name) => ({
          name,
          message: bridgeImportMessage,
        })),
      ],
    },
  },
);

import { builtinModules } from "node:module";
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

// The core's no-platform rule (AGENTS.md). Exported so the purity probe test uses the very same rules.
const nodeBuiltins = builtinModules.flatMap((m) => [m, `${m}/*`, `node:${m}`]);
const notRelative = ":not([source.value=/^\\.\\.?\\//])";
const platformGlobals = [
  "window",
  "document",
  "navigator",
  "process",
  "Buffer",
  "global",
  "globalThis",
  "self",
  "require",
  "module",
  "__dirname",
  "__filename",
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "setTimeout",
  "setInterval",
  "setImmediate",
  "queueMicrotask",
  "crypto",
  "Crypto",
];

export const corePurityRules = {
  "no-restricted-imports": [
    "error",
    {
      paths: nodeBuiltins.map((name) => ({
        name,
        message: "The core has no platform code: reach the outside only through the port (src/core/port.ts).",
      })),
      patterns: [
        {
          group: [
            "**/desktop/**",
            "**/ui/**",
            "**/preload/**",
            "electron",
            "electron/*",
            "react",
            "react/*",
            "react-dom",
            "react-dom/*",
          ],
          message: "The core must not import the adapters, the UI or their libraries.",
        },
      ],
    },
  ],
  "no-restricted-globals": [
    "error",
    ...platformGlobals.map((name) => ({
      name,
      message: "The core has no platform code: use the port (the clock port for time).",
    })),
  ],
  "no-restricted-properties": [
    "error",
    { object: "Date", property: "now", message: "Time comes from the clock port." },
    { object: "Math", property: "random", message: "Randomness comes through a port, added when needed." },
  ],
  "no-restricted-syntax": [
    "error",
    {
      selector: `:matches(ImportDeclaration, ExportAllDeclaration, ExportNamedDeclaration[source], ImportExpression)${notRelative}`,
      message: "The core imports only its own files (relative paths): no packages, no Node, no dynamic specifiers.",
    },
    { selector: "TSImportEqualsDeclaration", message: "The core imports only its own files." },
    { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "Time comes from the clock port." },
    { selector: "CallExpression[callee.name='Date']", message: "Time comes from the clock port." },
  ],
};

export default tseslint.config(
  { ignores: ["out/", "dist/", "node_modules/", "test-results/", "playwright-report/", "tests/purity/probes/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/desktop/**", "src/preload/**", "tests/**", "scripts/**", "*.ts", "*.mts"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["src/ui/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    languageOptions: { globals: globals.browser },
    rules: reactHooks.configs.recommended.rules,
  },
  { files: ["src/core/**/*.ts"], ignores: ["src/core/**/*.test.ts"], rules: corePurityRules },
  // The renderer sees the core only through its public face (src/core/index.ts), types included, so what a core
  // folder hides stays hidden. Tests may reach further in, to build a record by hand.
  {
    files: ["src/ui/**/*.{ts,tsx}"],
    ignores: ["src/ui/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(\\.\\./)+core/",
              message: "The UI imports the core only from its index (src/core/index.ts): export what it needs there.",
            },
          ],
        },
      ],
    },
  },
);

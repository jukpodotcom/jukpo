import { builtinModules } from "node:module";
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import stylistic from "@stylistic/eslint-plugin";

// The core's no-platform rule (AGENTS.md). Exported so the purity probe test uses the very same rules.
const nodeBuiltins = builtinModules.flatMap((m) => [m, `${m}/*`, `node:${m}`]);
const importForms =
  ":matches(ImportDeclaration, ExportAllDeclaration, ExportNamedDeclaration[source], ImportExpression)";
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
      selector: `${importForms}${notRelative}`,
      message: "The core imports only its own files (relative paths): no packages, no Node, no dynamic specifiers.",
    },
    { selector: "TSImportEqualsDeclaration", message: "The core imports only its own files." },
    { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "Time comes from the clock port." },
    { selector: "CallExpression[callee.name='Date']", message: "Time comes from the clock port." },
  ],
};

/**
 * Where the rules above are not yet kept, one entry per folder. Each folder's fix removes its entry, so the list only
 * shrinks; a file outside it is held to every rule now.
 */
const STILL_TO_FIX = [
  "electron.vite.config.ts",
  "playwright.config.ts",
  "scripts/*",
  "src/core/*.ts",
  "src/core/content/**",
  "src/core/device/**",
  "src/core/drafting/**",
  "src/core/grading/**",
  "src/core/learning/**",
  "src/core/look/**",
  "src/core/models/**",
  "src/core/notes/**",
  "src/core/record/**",
  "src/core/sidebar/**",
  "src/core/spaces/**",
  "src/core/study/**",
  "src/core/teaching/**",
  "src/core/testing/**",
  "src/core/tutor/**",
  "src/core/workspace/**",
  "src/desktop/*.ts",
  "src/desktop/files/**",
  "src/desktop/models/**",
  "src/desktop/window/**",
  "src/preload/**",
  "src/ui/*.{ts,tsx}",
  "src/ui/app/**",
  "src/ui/components/**",
  "src/ui/content/**",
  "src/ui/learn/**",
  "src/ui/notes/**",
  "src/ui/screens/**",
  "src/ui/shell/**",
  "src/ui/splits/**",
  "src/ui/style/**",
  "tests/drag/**",
  "tests/e2e/**",
  "tests/packaged/**",
  "tests/purity/**",
  "tests/repo/**",
  "tests/screens/**",
  "tests/support/**",
  "tests/ui/**",
];

export default tseslint.config(
  { ignores: ["out/", "dist/", "node_modules/", "test-results/", "playwright-report/", "tests/purity/probes/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // The rule-book's hard rules, checked rather than reviewed: one idea per line within 120 columns, strings and
  // comments included, and no assertion that overrules the compiler (`as const` only fixes a literal's type).
  {
    plugins: { "@stylistic": stylistic },
    rules: {
      "@stylistic/max-len": ["error", { code: 120, tabWidth: 2 }],
      "@typescript-eslint/consistent-type-assertions": ["error", { assertionStyle: "never" }],
      "@typescript-eslint/no-non-null-assertion": "error",
    },
  },
  // A test may assert what it has just built; the rule-book's ban is for the code that decides.
  {
    files: ["**/*.test.{ts,tsx}", "tests/**"],
    rules: {
      "@typescript-eslint/consistent-type-assertions": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
  {
    files: STILL_TO_FIX,
    rules: {
      "@stylistic/max-len": "off",
      "@typescript-eslint/consistent-type-assertions": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
  // Generated: one icon per line, as the generator writes it.
  { files: ["src/core/look/icon-catalog.ts"], rules: { "@stylistic/max-len": "off" } },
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

import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  { ignores: ["out/", "dist/", "node_modules/", "test-results/", "playwright-report/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ["src/desktop/**", "src/preload/**", "tests/**", "*.ts"], languageOptions: { globals: globals.node } },
  { files: ["src/ui/**/*.{ts,tsx}"], plugins: { "react-hooks": reactHooks }, languageOptions: { globals: globals.browser }, rules: reactHooks.configs.recommended.rules },
  {
    // The core's no-platform rule (AGENTS.md): it runs unchanged on desktop, mobile and in tests.
    files: ["src/core/**/*.ts"],
    ignores: ["src/core/**/*.test.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          { group: ["node:*", "fs", "fs/*", "path", "os", "child_process", "crypto", "electron", "electron/*", "react", "react/*", "react-dom", "react-dom/*"], message: "The core has no platform code: reach the outside only through the port (src/core/port.ts)." },
          { group: ["**/desktop/**", "**/ui/**", "**/preload/**"], message: "The core must not import the adapters or the UI." },
        ],
      }],
      "no-restricted-globals": ["error", ...["window", "document", "navigator", "process", "Buffer", "localStorage", "fetch", "setTimeout", "setInterval", "require"].map((name) => ({ name, message: "The core has no platform code: use the port." }))],
    },
  },
);

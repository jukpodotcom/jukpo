import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig, type Plugin } from "vite";
import { cspPlugin } from "./csp-plugin";

const mobileDevCsp = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*",
  "img-src 'self' data: blob: jukpo-file: http: https:",
  "media-src blob: http: https:",
  "frame-src https://www.youtube-nocookie.com https://player.vimeo.com",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const sqlWasmFile = "assets/sql-wasm.wasm";

// jeep-sqlite (the browser fallback for Capacitor SQLite) loads sql-wasm.wasm by fixed name, and the binary must
// match the sql.js glue bundled inside jeep-sqlite; that is why both packages are pinned to exact versions.
function sqlWasmAsset(): Plugin {
  const source = createRequire(import.meta.url).resolve("sql.js/dist/sql-wasm.wasm");
  return {
    name: "sql-wasm-asset",
    configureServer(server) {
      server.middlewares.use(`/${sqlWasmFile}`, (_req, res) => {
        void readFile(source).then((bytes) => {
          res.setHeader("content-type", "application/wasm");
          res.end(bytes);
        });
      });
    },
    async generateBundle() {
      this.emitFile({ type: "asset", fileName: sqlWasmFile, source: await readFile(source) });
    },
  };
}

export default defineConfig({
  root: "src/renderer",
  resolve: {
    alias: {
      "#platform-bridge": path.resolve(import.meta.dirname, "src/renderer/mobile-bridge.ts"),
    },
  },
  plugins: [svelte(), cspPlugin("mobile-dev-csp", "serve", mobileDevCsp), sqlWasmAsset()],
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
  },
});

import { readFile } from "node:fs/promises";
import path from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "electron-vite";
import type { Plugin } from "vite";
import { cspPlugin } from "./csp-plugin";

const desktopCsp = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob: jukpo-file: http: https:",
  "media-src blob: jukpo-file: http: https:",
  "frame-src https://www.youtube-nocookie.com https://player.vimeo.com",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const desktopDevCsp = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' ws://localhost:* ws://127.0.0.1:*",
  "img-src 'self' data: blob: jukpo-file: http: https:",
  "media-src blob: jukpo-file: http: https:",
  "frame-src https://www.youtube-nocookie.com https://player.vimeo.com",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

// The main process loads its window and dock icons from beside its own bundle, in dev and packaged builds alike.
function desktopIconAssets(): Plugin {
  return {
    name: "desktop-icon-assets",
    async generateBundle() {
      for (const fileName of ["icon.png", "icon-mac.png"]) {
        this.emitFile({
          type: "asset",
          fileName,
          source: await readFile(path.resolve(import.meta.dirname, "build", fileName)),
        });
      }
    },
  };
}

export default defineConfig({
  main: {
    plugins: [desktopIconAssets()],
    build: {
      externalizeDeps: { exclude: ["@jukpo/core"] },
      lib: { entry: "src/desktop/main.ts" },
      rollupOptions: { output: { entryFileNames: "index.js" } },
    },
  },
  preload: {
    build: {
      lib: { entry: "src/desktop/preload.ts" },
      rollupOptions: { output: { format: "cjs", entryFileNames: "index.cjs" } },
    },
  },
  renderer: {
    resolve: {
      alias: {
        "#platform-bridge": path.resolve(import.meta.dirname, "src/renderer/desktop-bridge.ts"),
      },
    },
    build: {
      rollupOptions: {
        input: {
          index: path.resolve(import.meta.dirname, "src/renderer/index.html"),
          "pdf-thumb": path.resolve(import.meta.dirname, "src/renderer/pdf-thumb.html"),
        },
      },
    },
    plugins: [
      svelte(),
      cspPlugin("desktop-csp", "build", desktopCsp),
      cspPlugin("desktop-dev-csp", "serve", desktopDevCsp),
    ],
  },
});

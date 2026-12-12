import path from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "electron-vite";

const desktopCsp =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";

export default defineConfig({
  main: {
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
    plugins: [
      svelte(),
      {
        name: "desktop-csp",
        apply: "build",
        transformIndexHtml(html) {
          const next = html.replace(
            /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")[^"]*(")/,
            `$1${desktopCsp}$2`,
          );
          if (next === html) {
            throw new Error("desktop-csp plugin could not locate Content-Security-Policy meta tag.");
          }
          return next;
        },
      },
    ],
  },
});

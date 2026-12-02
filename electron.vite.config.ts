import { resolve } from "node:path";
import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

export default defineConfig({
  // Whether updating may be on: only a build made with JUKPO_UPDATES=1 says so (see the release workflow and
  // src/desktop/updates.ts).
  main: {
    define: { __JUKPO_UPDATES__: JSON.stringify(process.env["JUKPO_UPDATES"] === "1") },
    build: { rollupOptions: { input: { main: resolve("src/desktop/main.ts") } } },
  },
  preload: { build: { rollupOptions: { input: { index: resolve("src/preload/index.ts") } } } },
  renderer: {
    root: "src/ui",
    build: { minify: true, assetsInlineLimit: 0, rollupOptions: { input: { index: resolve("src/ui/index.html") } } },
    plugins: [react(), tailwind()],
  },
});

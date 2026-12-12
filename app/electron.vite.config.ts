import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "electron-vite";

export default defineConfig({
  main: {
    build: {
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
    plugins: [svelte()],
  },
});

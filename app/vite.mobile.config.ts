import path from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

export default defineConfig({
  root: "src/renderer",
  resolve: {
    alias: {
      "#platform-bridge": path.resolve(import.meta.dirname, "src/renderer/mobile-bridge.ts"),
    },
  },
  plugins: [svelte()],
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
  },
});

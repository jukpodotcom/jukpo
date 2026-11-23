import { resolve } from "node:path";
import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

export default defineConfig({
  main: { build: { rollupOptions: { input: { main: resolve("src/desktop/main.ts") } } } },
  preload: { build: { rollupOptions: { input: { index: resolve("src/preload/index.ts") } } } },
  renderer: {
    root: "src/ui",
    build: { minify: true, rollupOptions: { input: { index: resolve("src/ui/index.html") } } },
    plugins: [react(), tailwind()],
  },
});

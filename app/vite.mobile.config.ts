import path from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";
import { cspPlugin } from "./csp-plugin";

const mobileDevCsp = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*",
  "img-src 'self' data:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export default defineConfig({
  root: "src/renderer",
  resolve: {
    alias: {
      "#platform-bridge": path.resolve(import.meta.dirname, "src/renderer/mobile-bridge.ts"),
    },
  },
  plugins: [svelte(), cspPlugin("mobile-dev-csp", "serve", mobileDevCsp)],
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
  },
});

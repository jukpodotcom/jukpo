// Vite plugin that swaps the Content-Security-Policy meta tag for a specific build or dev-server mode.
import type { Plugin } from "vite";

const cspMetaPattern = /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")[^"]*(")/;

export function cspPlugin(name: string, apply: "build" | "serve", policy: string): Plugin {
  return {
    name,
    apply,
    transformIndexHtml(html) {
      if (!cspMetaPattern.test(html)) {
        throw new Error(`${name} could not locate Content-Security-Policy meta tag.`);
      }
      return html.replace(cspMetaPattern, (_match, before: string, after: string) => `${before}${policy}${after}`);
    },
  };
}

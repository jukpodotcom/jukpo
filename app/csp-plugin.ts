// Vite plugin that swaps the Content-Security-Policy meta tag of the App's `index.html` for a build or dev-server mode.
// Other pages, such as the PDF preview, keep the stricter policy written in their own markup.
import path from "node:path";
import type { Plugin } from "vite";

const cspMetaPattern = /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")[^"]*(")/;

export function cspPlugin(name: string, apply: "build" | "serve", policy: string): Plugin {
  return {
    name,
    apply,
    transformIndexHtml(html, { filename }) {
      if (path.basename(filename) !== "index.html") return html;
      if (!cspMetaPattern.test(html)) {
        throw new Error(`${name} could not locate Content-Security-Policy meta tag.`);
      }
      return html.replace(cspMetaPattern, (_match, before: string, after: string) => `${before}${policy}${after}`);
    },
  };
}

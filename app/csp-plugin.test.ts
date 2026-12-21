import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cspPlugin } from "./csp-plugin";

const strictPreviewCsp = "default-src 'none'; script-src 'self'; img-src data:";
const page = (csp: string): string =>
  `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp}" /></head></html>`;

describe("cspPlugin", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "jukpo-csp-"));
    await writeFile(path.join(root, "index.html"), page("default-src 'none'"));
    await writeFile(path.join(root, "pdf-thumb.html"), page(strictPreviewCsp));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("sets the App policy on index.html and leaves the PDF preview's stricter policy alone", async () => {
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [cspPlugin("test-csp", "serve", "default-src 'self'")],
    });
    try {
      const transform = async (name: string) =>
        server.transformIndexHtml(`/${name}`, await readFile(path.join(root, name), "utf8"));
      expect(await transform("index.html")).toContain(`content="default-src 'self'"`);
      expect(await transform("pdf-thumb.html")).toContain(`content="${strictPreviewCsp}"`);
    } finally {
      await server.close();
    }
  });
});

describe("the App's policies", () => {
  it("play sound and video only from the App and its own Attachments, never from the web", async () => {
    const sources = ["electron.vite.config.ts", "vite.mobile.config.ts", "src/renderer/index.html"];
    const policies = await Promise.all(sources.map((name) => readFile(path.join(import.meta.dirname, name), "utf8")));
    const imageDirectives = policies.flatMap((policy) => policy.match(/img-src [^;"]*/g) ?? []);
    const mediaDirectives = policies.flatMap((policy) => policy.match(/media-src [^;"]*/g) ?? []);
    expect(imageDirectives).toHaveLength(4);
    expect(mediaDirectives).toEqual(Array.from({ length: 4 }, () => "media-src 'self' blob: jukpo-file:"));
  });
});

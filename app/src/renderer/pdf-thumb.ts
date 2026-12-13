// Page for Desktop PDF thumbnails: draws a PDF's first page on a canvas and returns it as a PNG data URL.
// It runs only in an offline, sandboxed, hidden window with no Bridge, which calls `renderFirstPage` directly.
import { getDocument } from "pdfjs-dist";
import * as pdfWorker from "pdfjs-dist/build/pdf.worker.mjs";

// pdf.js runs its worker code on this thread when it finds it here, so the page never starts a Worker.
Reflect.set(globalThis, "pdfjsWorker", pdfWorker);

async function renderFirstPage(base64: string, longestEdge: number): Promise<string> {
  const data = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const loading = getDocument({ data, disableFontFace: true, useSystemFonts: false, enableXfa: false });
  try {
    const pdf = await loading.promise;
    const page = await pdf.getPage(1);
    const natural = page.getViewport({ scale: 1 });
    const scale = Math.min(longestEdge / natural.width, longestEdge / natural.height);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    await page.render({ canvas, viewport, background: "#ffffff" }).promise;
    return canvas.toDataURL("image/png");
  } finally {
    await loading.destroy();
  }
}

Reflect.set(globalThis, "renderFirstPage", renderFirstPage);

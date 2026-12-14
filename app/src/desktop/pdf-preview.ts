// Renders a PDF's first page to a cached PNG inside a throwaway, sandboxed, offline, hidden BrowserWindow.
// Hides the renderer page, its network lockdown, the timeout, and one-at-a-time rendering; callers only see PNG bytes.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { decodeBase64, encodeBase64, isUuid } from "@jukpo/core";
import { BrowserWindow, session, type Session } from "electron";

export type PdfPreview = {
  /** Resolves the first page as PNG bytes, rendering and caching it first; undefined when `pdf` will not render. */
  thumbnail(spaceId: string, attachmentId: string, pdf: Uint8Array): Promise<Uint8Array | undefined>;
  /** Resolves a thumbnail rendered earlier, without rendering. */
  cached(spaceId: string, attachmentId: string): Promise<Uint8Array | undefined>;
  /** Deletes every cached thumbnail of the Space. */
  removeSpace(spaceId: string): Promise<void>;
};

export type PdfPreviewOptions = {
  /** Thumbnails live under `<rootDir>/.thumbs/`, apart from Attachment bytes. */
  rootDir: string;
  /** The bundled `pdf-thumb.html` page; the window may load nothing outside its directory. */
  pageUrl: string;
  timeoutMs?: number;
};

const partition = "jukpo-pdf-preview";
const longestEdge = 640;
const pngDataPrefix = "data:image/png;base64,";

export function createPdfPreview({ rootDir, pageUrl, timeoutMs = 20_000 }: PdfPreviewOptions): PdfPreview {
  const thumbsDir = path.join(rootDir, ".thumbs");
  const inFlight = new Map<string, Promise<Uint8Array | undefined>>();
  let queue: Promise<unknown> = Promise.resolve();
  const isolated = lockDownSession(new URL(".", pageUrl).href);

  const spaceDir = (spaceId: string): string => {
    if (!isUuid(spaceId)) throw new RangeError("Expected a Space UUID.");
    return path.join(thumbsDir, spaceId);
  };
  const fileOf = (spaceId: string, attachmentId: string): string => {
    if (!isUuid(attachmentId)) throw new RangeError("Expected an Attachment UUID.");
    return path.join(spaceDir(spaceId), `${attachmentId}.png`);
  };

  async function cached(spaceId: string, attachmentId: string): Promise<Uint8Array | undefined> {
    try {
      return new Uint8Array(await readFile(fileOf(spaceId, attachmentId)));
    } catch {
      return undefined;
    }
  }

  async function renderAndCache(spaceId: string, attachmentId: string, pdf: Uint8Array) {
    const png = await renderInIsolation(isolated, pageUrl, pdf, timeoutMs).catch(() => undefined);
    if (png === undefined) return undefined;
    const target = fileOf(spaceId, attachmentId);
    await mkdir(path.dirname(target), { recursive: true });
    const temp = `${target}.tmp-${randomUUID()}`;
    await writeFile(temp, png);
    await rename(temp, target).catch(async (error: unknown) => {
      await rm(temp, { force: true });
      throw error;
    });
    return png;
  }

  return {
    cached,

    async removeSpace(spaceId) {
      await rm(spaceDir(spaceId), { recursive: true, force: true });
    },

    async thumbnail(spaceId, attachmentId, pdf) {
      const existing = await cached(spaceId, attachmentId);
      if (existing) return existing;
      if (!hasPdfHeader(pdf)) return undefined;
      const key = `${spaceId}/${attachmentId}`;
      const active = inFlight.get(key);
      if (active) return active;
      const run = queue.then(() => renderAndCache(spaceId, attachmentId, pdf));
      queue = run.catch(() => undefined);
      inFlight.set(key, run);
      try {
        return await run;
      } finally {
        inFlight.delete(key);
      }
    },
  };
}

/** The preview session can reach only the thumbnail page's own bundle, and asks for no permissions. */
function lockDownSession(allowedPrefix: string): Session {
  const isolated = session.fromPartition(partition, { cache: false });
  isolated.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !details.url.startsWith(allowedPrefix) && !details.url.startsWith("data:") });
  });
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  isolated.setPermissionCheckHandler(() => false);
  return isolated;
}

async function renderInIsolation(
  isolated: Session,
  pageUrl: string,
  pdf: Uint8Array,
  timeoutMs: number,
): Promise<Uint8Array | undefined> {
  const window = new BrowserWindow({
    show: false,
    width: longestEdge,
    height: longestEdge,
    webPreferences: {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webgl: false,
      spellcheck: false,
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("PDF preview timed out.")), timeoutMs);
  });
  try {
    const rendered: unknown = await Promise.race([
      window
        .loadURL(pageUrl)
        .then(() =>
          window.webContents.executeJavaScript(`renderFirstPage(${JSON.stringify(encodeBase64(pdf))}, ${longestEdge})`),
        ),
      timedOut,
    ]);
    if (typeof rendered !== "string" || !rendered.startsWith(pngDataPrefix)) return undefined;
    return decodeBase64(rendered.slice(pngDataPrefix.length));
  } finally {
    clearTimeout(timer);
    window.destroy();
  }
}

/** PDF readers accept a `%PDF-` header anywhere in the first kilobyte. */
function hasPdfHeader(bytes: Uint8Array): boolean {
  return new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-");
}

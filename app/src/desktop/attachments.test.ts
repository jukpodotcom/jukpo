import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { BrowserWindow } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientAttachments } from "../client/workspace-client";
import { createDesktopAttachments } from "./attachments";
import { pdfThumbnailUrl } from "./file-protocol";
import type { PdfPreview } from "./pdf-preview";

vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: {}, shell: {} }));

const png = Uint8Array.of(137, 80, 78, 71);

async function desktopAttachments(name: string, mime: string) {
  const openedDir = await mkdtemp(path.join(tmpdir(), "jukpo-opened-"));
  const rendered: string[] = [];
  const client: ClientAttachments = {
    add: async () => {
      throw new Error("Not used");
    },
    get: async () => undefined,
    read: async (spaceId, id) => ({ spaceId, id, name, mime, data: Uint8Array.of(37, 80, 68, 70) }),
  };
  const preview: PdfPreview = {
    async thumbnail(_spaceId, attachmentId) {
      rendered.push(attachmentId);
      return png;
    },
    cached: async () => png,
  };
  const { bridge } = await createDesktopAttachments({ client, preview, openedDir, window: new BrowserWindow() });
  return { bridge, rendered, openedDir };
}

describe("desktop PDF thumbnails", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it.each([
    ["scan", "application/pdf; charset=binary"],
    ["scan", "Application/PDF"],
    ["scan.pdf", "application/octet-stream"],
  ])("renders %s typed %s as a PDF", async (name, mime) => {
    const { bridge, rendered, openedDir } = await desktopAttachments(name, mime);
    dirs.push(openedDir);
    const [space, id] = [crypto.randomUUID(), crypto.randomUUID()];
    expect(await bridge.pdfThumbnailUrl(space, id)).toBe(pdfThumbnailUrl(space, id));
    expect(rendered).toEqual([id]);
  });

  it("renders no thumbnail for other files", async () => {
    const { bridge, rendered, openedDir } = await desktopAttachments("photo", "image/png");
    dirs.push(openedDir);
    expect(await bridge.pdfThumbnailUrl(crypto.randomUUID(), crypto.randomUUID())).toBeNull();
    expect(rendered).toEqual([]);
  });
});

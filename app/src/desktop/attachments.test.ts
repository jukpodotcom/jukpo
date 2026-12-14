import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { BrowserWindow } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientAttachments } from "../client/workspace-client";
import { createDesktopAttachments } from "./attachments";
import { pdfThumbnailUrl } from "./file-protocol";
import type { PdfPreview } from "./pdf-preview";

vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: {}, shell: {} }));

/** Paths whose removal, or their folders' removal, fails the way Windows refuses to delete a file held open. */
const heldOpen = vi.hoisted(() => new Set<string>());

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    rm: async (target: string, options?: { recursive?: boolean; force?: boolean }) => {
      const holds = [...heldOpen].some((held) => held === target || held.startsWith(`${target}/`));
      if (holds) throw Object.assign(new Error(`EBUSY: resource busy, rm '${target}'`), { code: "EBUSY" });
      return real.rm(target, options);
    },
  };
});

const png = Uint8Array.of(137, 80, 78, 71);

async function desktopAttachments(name: string, mime: string) {
  const openedDir = await mkdtemp(path.join(tmpdir(), "jukpo-opened-"));
  const rendered: string[] = [];
  const client: ClientAttachments = {
    add: async () => {
      throw new Error("Not used");
    },
    discard: async () => {},
    get: async () => undefined,
    read: async (spaceId, id) => ({ spaceId, id, name, mime, data: Uint8Array.of(37, 80, 68, 70) }),
  };
  const preview: PdfPreview = {
    async thumbnail(_spaceId, attachmentId) {
      rendered.push(attachmentId);
      return png;
    },
    cached: async () => png,
    removeSpace: async () => {},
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

describe("desktop opened copies", () => {
  afterEach(() => {
    heldOpen.clear();
  });

  it("starts even when a viewer still holds an earlier copy open, and removes every other copy", async () => {
    const openedDir = await mkdtemp(path.join(tmpdir(), "jukpo-opened-"));
    try {
      const [held, free] = [path.join(openedDir, "held"), path.join(openedDir, "free")];
      await mkdir(held);
      await mkdir(free);
      await writeFile(path.join(held, "scan.pdf"), "x");
      await writeFile(path.join(free, "photo.png"), "y");
      heldOpen.add(held);

      const client: ClientAttachments = {
        add: async () => {
          throw new Error("Not used");
        },
        discard: async () => {},
        get: async () => undefined,
        read: async () => {
          throw new Error("Not used");
        },
      };
      const preview: PdfPreview = {
        thumbnail: async () => undefined,
        cached: async () => undefined,
        removeSpace: async () => {},
      };
      await createDesktopAttachments({ client, preview, openedDir, window: new BrowserWindow() });

      expect(await readdir(openedDir)).toEqual(["held"]);
    } finally {
      heldOpen.clear();
      await rm(openedDir, { recursive: true, force: true });
    }
  });
});

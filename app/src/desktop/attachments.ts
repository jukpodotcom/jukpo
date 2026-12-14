// Desktop AttachmentsBridge: renders through `jukpo-file://`, opens only safe file types in the OS, and saves copies.
// Hides temporary copies for the OS viewer and the PDF thumbnail cache behind the shared Bridge contract.
import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { dialog, shell, type BrowserWindow } from "electron";
import type { AttachmentsBridge } from "../bridge";
import type { ClientAttachments, LocalAttachment } from "../client/workspace-client";
import { isSafeOpenExtension, safeInlineMime, sanitizeAttachmentFilename } from "../safe-extensions";
import { attachmentUrl, pdfThumbnailUrl, type FileSources } from "./file-protocol";
import type { PdfPreview } from "./pdf-preview";

export type DesktopAttachments = {
  bridge: AttachmentsBridge;
  /** What `jukpo-file://` may serve: only Attachments in Spaces a signed-in Account can read. */
  sources: FileSources;
};

export type DesktopAttachmentsDeps = {
  client: ClientAttachments;
  preview: PdfPreview;
  /** Holds copies handed to the OS viewer; emptied here at startup of every copy no viewer still holds open. */
  openedDir: string;
  window: BrowserWindow;
};

export async function createDesktopAttachments({
  client,
  preview,
  openedDir,
  window,
}: DesktopAttachmentsDeps): Promise<DesktopAttachments> {
  const staleCopies = await readdir(openedDir).catch(() => []);
  // On Windows a viewer still holding a copy makes removing it fail, so that copy waits for a later start.
  await Promise.all(
    staleCopies.map((copy) => rm(path.join(openedDir, copy), { recursive: true, force: true }).catch(() => undefined)),
  );

  const isPdf = (attachment: LocalAttachment): boolean =>
    safeInlineMime(attachment.mime) === "application/pdf" || attachment.name.toLowerCase().endsWith(".pdf");

  const bridge: AttachmentsBridge = {
    add: (accountId, spaceId, noteId, file) => client.add(accountId, spaceId, noteId, file),
    get: (spaceId, attachmentId) => client.get(spaceId, attachmentId),
    discard: (spaceId, attachmentId) => client.discard(spaceId, attachmentId),

    async url(spaceId, attachmentId) {
      await client.read(spaceId, attachmentId);
      return attachmentUrl(spaceId, attachmentId);
    },

    async pdfThumbnailUrl(spaceId, attachmentId) {
      const attachment = await client.read(spaceId, attachmentId);
      if (!isPdf(attachment)) return null;
      const png = await preview.thumbnail(spaceId, attachmentId, attachment.data);
      return png ? pdfThumbnailUrl(spaceId, attachmentId) : null;
    },

    async open(spaceId, attachmentId) {
      const attachment = await client.read(spaceId, attachmentId);
      const name = sanitizeAttachmentFilename(attachment.name);
      if (!isSafeOpenExtension(name)) return { kind: "blocked-unsafe-extension" };
      const dir = path.join(openedDir, randomUUID());
      await mkdir(dir, { recursive: true });
      const copy = path.join(dir, name);
      await writeFile(copy, attachment.data, { mode: 0o600 });
      const failure = await shell.openPath(copy);
      if (failure !== "") throw new Error(`Couldn't open that attachment: ${failure}`);
      return { kind: "opened" };
    },

    async saveAs(spaceId, attachmentId) {
      const attachment = await client.read(spaceId, attachmentId);
      const chosen = await dialog.showSaveDialog(window, { defaultPath: sanitizeAttachmentFilename(attachment.name) });
      if (chosen.canceled || chosen.filePath === undefined || chosen.filePath === "") return { kind: "cancelled" };
      await writeFile(chosen.filePath, attachment.data);
      return { kind: "saved" };
    },
  };

  const sources: FileSources = {
    attachment: (spaceId, attachmentId) => client.read(spaceId, attachmentId),
    async pdfThumbnail(spaceId, attachmentId) {
      await client.get(spaceId, attachmentId);
      return preview.cached(spaceId, attachmentId);
    },
  };

  return { bridge, sources };
}

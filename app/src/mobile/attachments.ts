// Mobile AttachmentsBridge: renders from blob URLs typed with an inline-safe MIME, opens only safe file types, and
// saves copies to Documents. Mobile renders no PDF thumbnails; PDFs show as file cards and open in a viewer.
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { encodeBase64 } from "@jukpo/core";
import type { AttachmentsBridge } from "../bridge";
import type { ClientAttachments } from "../client/workspace-client";
import { isSafeOpenExtension, safeInlineMime, sanitizeAttachmentFilename } from "../safe-extensions";

/** Blob URLs pin decrypted bytes in memory, so only the most recently used ones stay alive. */
const maxLiveUrls = 24;

export function createMobileAttachments(client: ClientAttachments): AttachmentsBridge {
  const liveUrls = new Map<string, string>();

  async function url(spaceId: string, attachmentId: string): Promise<string> {
    const key = `${spaceId}/${attachmentId}`;
    const live = liveUrls.get(key);
    if (live !== undefined) {
      liveUrls.delete(key);
      liveUrls.set(key, live);
      return live;
    }
    const attachment = await client.read(spaceId, attachmentId);
    const blob = new Blob([Uint8Array.from(attachment.data)], { type: safeInlineMime(attachment.mime) });
    const created = URL.createObjectURL(blob);
    liveUrls.set(key, created);
    for (const [oldest, oldUrl] of liveUrls) {
      if (liveUrls.size <= maxLiveUrls) break;
      liveUrls.delete(oldest);
      URL.revokeObjectURL(oldUrl);
    }
    return created;
  }

  return {
    add: (accountId, spaceId, noteId, file) => client.add(accountId, spaceId, noteId, file),
    get: (spaceId, attachmentId) => client.get(spaceId, attachmentId),
    url,
    pdfThumbnailUrl: async () => null,

    async open(spaceId, attachmentId) {
      const attachment = await client.read(spaceId, attachmentId);
      if (!isSafeOpenExtension(attachment.name)) return { kind: "blocked-unsafe-extension" };
      window.open(await url(spaceId, attachmentId), "_blank", "noopener,noreferrer");
      return { kind: "opened" };
    },

    async saveAs(spaceId, attachmentId) {
      const attachment = await client.read(spaceId, attachmentId);
      const name = sanitizeAttachmentFilename(attachment.name);
      if (Capacitor.getPlatform() === "web") {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([Uint8Array.from(attachment.data)]));
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
        return { kind: "saved" };
      }
      await Filesystem.writeFile({
        path: name,
        data: encodeBase64(attachment.data),
        directory: Directory.Documents,
        recursive: true,
      });
      return { kind: "saved" };
    },
  };
}

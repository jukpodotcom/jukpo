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

export type MobileAttachments = AttachmentsBridge & {
  /** Revokes blob URLs for Attachments no signed-in Account can read any more, freeing their decrypted bytes. */
  revokeUnreadable(): Promise<void>;
};

type LiveUrl = { spaceId: string; attachmentId: string; url: string };

export function createMobileAttachments(client: ClientAttachments): MobileAttachments {
  const liveUrls = new Map<string, LiveUrl>();
  const creating = new Map<string, Promise<string>>();

  const revoke = (key: string): void => {
    const live = liveUrls.get(key);
    if (live === undefined) return;
    liveUrls.delete(key);
    URL.revokeObjectURL(live.url);
  };

  async function createUrl(key: string, spaceId: string, attachmentId: string): Promise<string> {
    const attachment = await client.read(spaceId, attachmentId);
    const blob = new Blob([Uint8Array.from(attachment.data)], { type: safeInlineMime(attachment.mime) });
    const created = URL.createObjectURL(blob);
    liveUrls.set(key, { spaceId, attachmentId, url: created });
    for (const oldest of liveUrls.keys()) {
      if (liveUrls.size <= maxLiveUrls) break;
      revoke(oldest);
    }
    return created;
  }

  async function url(spaceId: string, attachmentId: string): Promise<string> {
    const key = `${spaceId}/${attachmentId}`;
    // Access can end after a URL was made, so each request is checked before a cached URL is handed out.
    await client.get(spaceId, attachmentId);
    const live = liveUrls.get(key);
    if (live !== undefined) {
      liveUrls.delete(key);
      liveUrls.set(key, live);
      return live.url;
    }
    const pending = creating.get(key);
    if (pending) return pending;
    const run = (async (): Promise<string> => {
      try {
        return await createUrl(key, spaceId, attachmentId);
      } finally {
        creating.delete(key);
      }
    })();
    creating.set(key, run);
    return run;
  }

  return {
    add: (accountId, spaceId, noteId, file) => client.add(accountId, spaceId, noteId, file),
    get: (spaceId, attachmentId) => client.get(spaceId, attachmentId),
    url,
    pdfThumbnailUrl: async () => null,

    async revokeUnreadable() {
      for (const [key, live] of [...liveUrls]) {
        const readable = await client.get(live.spaceId, live.attachmentId).then(
          () => true,
          () => false,
        );
        if (!readable && liveUrls.get(key) === live) revoke(key);
      }
    },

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

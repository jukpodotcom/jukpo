// Mobile AttachmentsBridge: renders from blob URLs typed with an inline-safe MIME, opens only safe file types, and
// saves copies to Documents. Mobile renders no PDF thumbnails; PDFs show as file cards and open in a viewer.
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { encodeBase64 } from "@jukpo/core";
import type { AttachmentsBridge } from "../bridge";
import type { ClientAttachments, LocalAttachment } from "../client/workspace-client";
import { isSafeOpenExtension, safeInlineMime, sanitizeAttachmentFilename } from "../safe-extensions";

/** Blob URLs pin decrypted bytes in memory, so only the most recently used ones stay alive. */
const maxLiveUrls = 24;
/** The cache folder holding the one copy most recently handed to the share sheet. */
const openedPath = "opened";

export type MobileAttachments = AttachmentsBridge & {
  /** Revokes blob URLs for Attachments no signed-in Account can read any more, freeing their decrypted bytes. */
  revokeUnreadable(): Promise<void>;
};

type LiveUrl = { spaceId: string; attachmentId: string; url: string };

export function createMobileAttachments(client: ClientAttachments): MobileAttachments {
  const liveUrls = new Map<string, LiveUrl>();
  const creating = new Map<string, Promise<string>>();
  /** Native saves run one at a time, so two copies of one name never pick the same free name. */
  let saving: Promise<unknown> = Promise.resolve();

  const revoke = (key: string): void => {
    const live = liveUrls.get(key);
    if (live === undefined) return;
    liveUrls.delete(key);
    URL.revokeObjectURL(live.url);
  };

  /** Returns the live URL under `key`, if any, marking it most recently used. */
  function touch(key: string): string | undefined {
    const live = liveUrls.get(key);
    if (live === undefined) return undefined;
    liveUrls.delete(key);
    liveUrls.set(key, live);
    return live.url;
  }

  /** Returns the Attachment's live URL, creating it from `attachment` when there is none. */
  function keepUrl(attachment: LocalAttachment): string {
    const key = `${attachment.spaceId}/${attachment.id}`;
    const live = touch(key);
    if (live !== undefined) return live;
    const blob = new Blob([Uint8Array.from(attachment.data)], { type: safeInlineMime(attachment.mime) });
    const created = URL.createObjectURL(blob);
    liveUrls.set(key, { spaceId: attachment.spaceId, attachmentId: attachment.id, url: created });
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
    const live = touch(key);
    if (live !== undefined) return live;
    const pending = creating.get(key);
    if (pending) return pending;
    const run = (async (): Promise<string> => {
      try {
        return keepUrl(await client.read(spaceId, attachmentId));
      } finally {
        creating.delete(key);
      }
    })();
    creating.set(key, run);
    return run;
  }

  async function saveToDocuments(name: string, data: Uint8Array): Promise<void> {
    const run = saving.then(async () => {
      await Filesystem.writeFile({
        path: await freeDocumentName(name),
        data: encodeBase64(data),
        directory: Directory.Documents,
        recursive: true,
      });
    });
    saving = run.catch(() => undefined);
    await run;
  }

  return {
    add: (accountId, spaceId, noteId, file) => client.add(accountId, spaceId, noteId, file),
    get: (spaceId, attachmentId) => client.get(spaceId, attachmentId),
    discard: (spaceId, attachmentId) => client.discard(spaceId, attachmentId),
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
      const name = sanitizeAttachmentFilename(attachment.name);
      if (!isSafeOpenExtension(name)) return { kind: "blocked-unsafe-extension" };
      if (Capacitor.getPlatform() === "web") {
        window.open(keepUrl(attachment), "_blank", "noopener,noreferrer");
        return { kind: "opened" };
      }
      // A native WebView cannot open a blob URL, so the OS share sheet gets a file copy and offers viewers for it.
      await Filesystem.rmdir({ path: openedPath, directory: Directory.Cache, recursive: true }).catch(() => undefined);
      const { uri } = await Filesystem.writeFile({
        path: `${openedPath}/${crypto.randomUUID()}/${name}`,
        data: encodeBase64(attachment.data),
        directory: Directory.Cache,
        recursive: true,
      });
      await Share.share({ title: name, files: [uri] }).catch((error: unknown) => {
        if (!isShareCancelled(error)) throw error;
      });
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
      await saveToDocuments(name, attachment.data);
      return { kind: "saved" };
    },
  };
}

/** `name`, or the first of `name (2)`, `name (3)`, … that Documents does not hold, so a save never overwrites. */
async function freeDocumentName(name: string): Promise<string> {
  const dot = name.lastIndexOf(".");
  const [base, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let copy = 1; ; copy++) {
    // A sanitized name leaves room under the file system's 255-byte limit for this suffix.
    const candidate = copy === 1 ? name : `${base} (${copy})${extension}`;
    const taken = await Filesystem.stat({ path: candidate, directory: Directory.Documents }).then(
      () => true,
      () => false,
    );
    if (!taken) return candidate;
  }
}

/** The share plugins reject with "Share canceled" when the person closes the sheet without choosing anything. */
function isShareCancelled(error: unknown): boolean {
  return error instanceof Error && /cancel/i.test(error.message);
}

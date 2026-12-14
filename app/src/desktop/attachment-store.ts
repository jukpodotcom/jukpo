// Desktop AttachmentStore: decrypted Attachment bytes as files at `<rootDir>/<spaceId>/<attachmentId>`.
// Hides path building and crash-safe writes: a file only appears whole, from a synced temp file renamed into place.
import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { isUuid } from "@jukpo/core";
import type { AttachmentStore } from "../client/ports";

/** Only UUID path segments reach the file system, so no ID can climb out of `rootDir`. */
export function createDesktopAttachmentStore(rootDir: string): AttachmentStore {
  const spaceDir = (spaceId: string): string => {
    if (!isUuid(spaceId)) throw new RangeError("Expected a Space UUID.");
    return path.join(rootDir, spaceId);
  };
  const fileOf = (spaceId: string, attachmentId: string): string => {
    if (!isUuid(attachmentId)) throw new RangeError("Expected an Attachment UUID.");
    return path.join(spaceDir(spaceId), attachmentId);
  };

  return {
    async write(spaceId, attachmentId, bytes) {
      const target = fileOf(spaceId, attachmentId);
      const dir = path.dirname(target);
      const created = await mkdir(dir, { recursive: true });
      const temp = path.join(dir, `.tmp-${randomUUID()}`);
      try {
        const handle = await open(temp, "wx");
        try {
          await handle.writeFile(bytes);
          await handle.sync();
        } finally {
          await handle.close();
        }
        await rename(temp, target);
      } catch (error) {
        await rm(temp, { force: true });
        throw error;
      }
      await syncDirectory(dir);
      // A new Space folder's own entry must be durable too, or a crash could lose the folder with the file in it.
      if (created !== undefined) await syncDirectory(rootDir);
    },

    async read(spaceId, attachmentId) {
      try {
        return new Uint8Array(await readFile(fileOf(spaceId, attachmentId)));
      } catch (error) {
        if (isMissing(error)) return undefined;
        throw error;
      }
    },

    async has(spaceId, attachmentId) {
      try {
        return (await stat(fileOf(spaceId, attachmentId))).isFile();
      } catch (error) {
        if (isMissing(error)) return false;
        throw error;
      }
    },

    async remove(spaceId, attachmentId) {
      await rm(fileOf(spaceId, attachmentId), { force: true });
    },

    async removeSpace(spaceId) {
      await rm(spaceDir(spaceId), { recursive: true, force: true });
    },

    async listSpaces() {
      try {
        const entries = await readdir(rootDir, { withFileTypes: true });
        return entries.filter((entry) => entry.isDirectory() && isUuid(entry.name)).map((entry) => entry.name);
      } catch (error) {
        if (isMissing(error)) return [];
        throw error;
      }
    },
  };
}

/** Makes the rename durable on POSIX file systems; Windows cannot open a directory for syncing. */
async function syncDirectory(dir: string): Promise<void> {
  if (process.platform === "win32") return;
  const handle = await open(dir, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

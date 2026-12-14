// Mobile AttachmentStore over Capacitor Filesystem: app-private `Directory.Data/attachments/<spaceId>/<attachmentId>`.
// On the web platform Capacitor keeps those files in IndexedDB, so the browser build persists them across reloads too.
import { Directory, Filesystem, type FilesystemPlugin } from "@capacitor/filesystem";
import { decodeBase64, encodeBase64, isUuid } from "@jukpo/core";
import type { AttachmentStore } from "../client/ports";

export type FilesystemLike = Pick<
  FilesystemPlugin,
  "writeFile" | "readFile" | "deleteFile" | "rmdir" | "stat" | "rename" | "readdir"
>;

const directory = Directory.Data;
const rootPath = "attachments";

/** Only UUID path segments reach the file system, so no ID can climb out of the attachments folder. */
export function createMobileAttachmentStore(fs: FilesystemLike = Filesystem): AttachmentStore {
  const spaceDir = (spaceId: string): string => {
    if (!isUuid(spaceId)) throw new RangeError("Expected a Space UUID.");
    return `${rootPath}/${spaceId}`;
  };
  const fileOf = (spaceId: string, attachmentId: string): string => {
    if (!isUuid(attachmentId)) throw new RangeError("Expected an Attachment UUID.");
    return `${spaceDir(spaceId)}/${attachmentId}`;
  };
  const has = async (spaceId: string, attachmentId: string): Promise<boolean> => {
    const path = fileOf(spaceId, attachmentId);
    try {
      return (await fs.stat({ path, directory })).type === "file";
    } catch {
      return false;
    }
  };

  async function replace(spaceId: string, attachmentId: string, bytes: Uint8Array): Promise<void> {
    const target = fileOf(spaceId, attachmentId);
    const temp = `${spaceDir(spaceId)}/.tmp-${crypto.randomUUID()}`;
    await fs.writeFile({ path: temp, data: encodeBase64(bytes), directory, recursive: true });
    try {
      // Native renames refuse to replace a file, so a re-download first clears stale bytes.
      if (await has(spaceId, attachmentId)) await fs.deleteFile({ path: target, directory });
      await fs.rename({ from: temp, to: target, directory, toDirectory: directory });
    } catch (error) {
      await fs.deleteFile({ path: temp, directory }).catch(() => {});
      throw error;
    }
  }

  /** Writes to one file run in order, since two interleaved delete-then-rename swaps would collide. */
  const writes = new Map<string, Promise<void>>();

  return {
    async write(spaceId, attachmentId, bytes) {
      const target = fileOf(spaceId, attachmentId);
      const previous = writes.get(target);
      const run = (async (): Promise<void> => {
        await previous?.catch(() => undefined);
        await replace(spaceId, attachmentId, bytes);
      })();
      writes.set(target, run);
      try {
        await run;
      } finally {
        if (writes.get(target) === run) writes.delete(target);
      }
    },

    async read(spaceId, attachmentId) {
      if (!(await has(spaceId, attachmentId))) return undefined;
      const { data } = await fs.readFile({ path: fileOf(spaceId, attachmentId), directory });
      if (typeof data !== "string") return new Uint8Array(await data.arrayBuffer());
      const bytes = decodeBase64(data);
      if (bytes === undefined) throw new Error("Stored attachment bytes are not valid base64.");
      return bytes;
    },

    has,

    async remove(spaceId, attachmentId) {
      if (await has(spaceId, attachmentId)) await fs.deleteFile({ path: fileOf(spaceId, attachmentId), directory });
    },

    async removeSpace(spaceId) {
      await fs.rmdir({ path: spaceDir(spaceId), directory, recursive: true }).catch(() => {});
    },

    async listSpaces() {
      const listed = await fs.readdir({ path: rootPath, directory }).catch(() => ({ files: [] }));
      return listed.files.filter((file) => file.type === "directory" && isUuid(file.name)).map((file) => file.name);
    },
  };
}

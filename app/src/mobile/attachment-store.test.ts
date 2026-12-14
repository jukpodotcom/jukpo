import { randomUUID } from "node:crypto";
import { Directory } from "@capacitor/filesystem";
import { describe, expect, it } from "vitest";
import { createMobileAttachmentStore, type FilesystemLike } from "./attachment-store";

/** A Capacitor Filesystem stand-in that, like iOS and Android, refuses to rename onto an existing file. */
function fakeFilesystem(options: { blobReads?: boolean } = {}) {
  const files = new Map<string, string>();
  const keyOf = (path: string, directory: Directory | undefined): string => {
    if (directory !== Directory.Data) throw new Error(`Unexpected directory ${String(directory)}`);
    return path;
  };
  const fs: FilesystemLike = {
    async writeFile({ path, data, directory }) {
      if (typeof data !== "string") throw new Error("Expected base64 data");
      files.set(keyOf(path, directory), data);
      return { uri: path };
    },
    async readFile({ path, directory }) {
      const data = files.get(keyOf(path, directory));
      if (data === undefined) throw new Error("File does not exist");
      return { data: options.blobReads ? new Blob([Buffer.from(data, "base64")]) : data };
    },
    async deleteFile({ path, directory }) {
      if (!files.delete(keyOf(path, directory))) throw new Error("File does not exist");
    },
    async rmdir({ path, directory }) {
      for (const key of [...files.keys()]) {
        if (key.startsWith(`${keyOf(path, directory)}/`)) files.delete(key);
      }
    },
    async stat({ path, directory }) {
      if (!files.has(keyOf(path, directory))) throw new Error("File does not exist");
      return { type: "file", size: 0, ctime: 0, mtime: 0, uri: path, name: path };
    },
    async readdir({ path, directory }) {
      const prefix = `${keyOf(path, directory)}/`;
      const names = new Set(
        [...files.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => key.slice(prefix.length).split("/")[0] ?? ""),
      );
      if (names.size === 0) throw new Error("Folder does not exist");
      return {
        files: [...names].map((name) => ({ name, type: "directory" as const, size: 0, ctime: 0, mtime: 0, uri: name })),
      };
    },
    async rename({ from, to, directory }) {
      const data = files.get(keyOf(from, directory));
      if (data === undefined || files.has(keyOf(to, directory))) throw new Error("Cannot rename");
      files.delete(from);
      files.set(to, data);
    },
  };
  return { fs, files };
}

describe("mobile attachment store", () => {
  it.each([false, true])("writes, replaces, reads, and removes files (web Blob reads: %s)", async (blobReads) => {
    const { fs, files } = fakeFilesystem({ blobReads });
    const store = createMobileAttachmentStore(fs);
    const space = randomUUID();
    const id = randomUUID();
    expect(await store.read(space, id)).toBeUndefined();

    await store.write(space, id, Uint8Array.of(1, 2, 3));
    expect([...files.keys()]).toEqual([`attachments/${space}/${id}`]);
    expect(await store.read(space, id)).toEqual(Uint8Array.of(1, 2, 3));

    await store.write(space, id, Uint8Array.of(7));
    expect(await store.read(space, id)).toEqual(Uint8Array.of(7));
    expect(files.size).toBe(1);

    await store.remove(space, id);
    await store.remove(space, id);
    expect(await store.has(space, id)).toBe(false);
  });

  it("removes one Space's files and refuses non-UUID path segments", async () => {
    const { fs } = fakeFilesystem();
    const store = createMobileAttachmentStore(fs);
    const [kept, dropped, id] = [randomUUID(), randomUUID(), randomUUID()];
    await store.write(kept, id, Uint8Array.of(1));
    await store.write(dropped, id, Uint8Array.of(2));
    await store.removeSpace(dropped);
    expect(await store.has(dropped, id)).toBe(false);
    expect(await store.has(kept, id)).toBe(true);
    await expect(store.write("../x", id, Uint8Array.of(1))).rejects.toThrow(RangeError);
    await expect(store.read(kept, "../../secrets")).rejects.toThrow(RangeError);
  });

  it("serializes concurrent writes to one Attachment, so the last write wins and no temp file leaks", async () => {
    const { fs, files } = fakeFilesystem();
    const store = createMobileAttachmentStore(fs);
    const space = randomUUID();
    const id = randomUUID();
    await store.write(space, id, Uint8Array.of(0));

    await Promise.all([1, 2, 3].map((value) => store.write(space, id, Uint8Array.of(value))));

    expect(await store.read(space, id)).toEqual(Uint8Array.of(3));
    expect([...files.keys()]).toEqual([`attachments/${space}/${id}`]);
  });

  it("lists the Spaces that have files, and none before any file is written", async () => {
    const { fs } = fakeFilesystem();
    const store = createMobileAttachmentStore(fs);
    expect(await store.listSpaces()).toEqual([]);
    const [first, second] = [randomUUID(), randomUUID()];
    await store.write(first, randomUUID(), Uint8Array.of(1));
    await store.write(second, randomUUID(), Uint8Array.of(2));
    expect((await store.listSpaces()).sort()).toEqual([first, second].sort());
  });
});

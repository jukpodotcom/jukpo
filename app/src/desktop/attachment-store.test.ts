import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDesktopAttachmentStore } from "./attachment-store";

/** Folders opened read-only, which is how the store fsyncs a directory. */
const syncedDirs = vi.hoisted((): string[] => []);

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    open: (file: string, flags: string) => {
      if (flags === "r") syncedDirs.push(file);
      return real.open(file, flags);
    },
  };
});

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeStore() {
  const root = await mkdtemp(path.join(os.tmpdir(), "jukpo-attachments-"));
  dirs.push(root);
  return { root, files: createDesktopAttachmentStore(root) };
}

describe("desktop attachment store", () => {
  it("writes whole files under <root>/<space>/<attachment> and reads, replaces, and removes them", async () => {
    const { root, files } = await makeStore();
    const space = randomUUID();
    const id = randomUUID();
    expect(await files.read(space, id)).toBeUndefined();
    expect(await files.has(space, id)).toBe(false);

    await files.write(space, id, Uint8Array.of(1, 2, 3));
    expect(await files.read(space, id)).toEqual(Uint8Array.of(1, 2, 3));
    expect(await files.has(space, id)).toBe(true);
    expect(await readdir(path.join(root, space))).toEqual([id]);

    await files.write(space, id, Uint8Array.of(9));
    expect(await files.read(space, id)).toEqual(Uint8Array.of(9));
    expect(await readdir(path.join(root, space))).toEqual([id]);

    await files.remove(space, id);
    await files.remove(space, id);
    expect(await files.has(space, id)).toBe(false);
  });

  it("removes a whole Space without touching other Spaces", async () => {
    const { files } = await makeStore();
    const [kept, dropped] = [randomUUID(), randomUUID()];
    const id = randomUUID();
    await files.write(kept, id, Uint8Array.of(1));
    await files.write(dropped, id, Uint8Array.of(2));
    await files.removeSpace(dropped);
    await files.removeSpace(dropped);
    expect(await files.read(dropped, id)).toBeUndefined();
    expect(await files.read(kept, id)).toEqual(Uint8Array.of(1));
  });

  it.each(["..", "../escape", "a/b", "", "not-a-uuid"])("refuses %j as a path segment", async (segment) => {
    const { files } = await makeStore();
    const uuid = randomUUID();
    await expect(files.write(segment, uuid, Uint8Array.of(1))).rejects.toThrow(RangeError);
    await expect(files.write(uuid, segment, Uint8Array.of(1))).rejects.toThrow(RangeError);
    await expect(files.read(uuid, segment)).rejects.toThrow(RangeError);
    await expect(files.removeSpace(segment)).rejects.toThrow(RangeError);
  });

  it("syncs the root folder only when a write creates a Space folder", async () => {
    const { root, files } = await makeStore();
    const space = randomUUID();
    syncedDirs.length = 0;
    await files.write(space, randomUUID(), Uint8Array.of(1));
    expect(syncedDirs).toEqual([path.join(root, space), root]);

    syncedDirs.length = 0;
    await files.write(space, randomUUID(), Uint8Array.of(2));
    expect(syncedDirs).toEqual([path.join(root, space)]);
  });

  it("lists the Spaces that have files, ignoring thumbnails and other folders", async () => {
    const { root, files } = await makeStore();
    const [first, second] = [randomUUID(), randomUUID()];
    await files.write(first, randomUUID(), Uint8Array.of(1));
    await files.write(second, randomUUID(), Uint8Array.of(2));
    await mkdir(path.join(root, ".thumbs", first), { recursive: true });
    await mkdir(path.join(root, "not-a-space"));
    expect((await files.listSpaces()).sort()).toEqual([first, second].sort());
    expect(await createDesktopAttachmentStore(path.join(root, "missing")).listSpaces()).toEqual([]);
  });
});

import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDesktopAttachmentStore } from "./attachment-store";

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
});

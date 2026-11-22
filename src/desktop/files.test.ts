import { mkdtemp, readdir, rm, writeFile, mkdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearTemp, createFiles } from "./files";
import type { FilesPort } from "../core/port";

let dir: string;
let files: FilesPort;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jukpo-files-"));
  files = createFiles(dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("desktop files", () => {
  it("reads null for a missing file and writes then reads text", async () => {
    expect(await files.readText("a.txt")).toBeNull();
    await files.writeText("a.txt", "héllo");
    expect(await files.readText("a.txt")).toBe("héllo");
  });

  it("creates parent folders and replaces whole, leaving no temp files", async () => {
    await files.writeText("x/y/z.json", "1");
    await files.writeText("x/y/z.json", "2");
    expect(await files.readText("x/y/z.json")).toBe("2");
    expect(await readdir(join(dir, "x/y"))).toEqual(["z.json"]);
    expect(await readdir(join(dir, ".tmp"))).toEqual([]);
  });

  it("lists sorted entries, empty for a missing folder", async () => {
    await writeFile(join(dir, "b.txt"), "");
    await mkdir(join(dir, "a"));
    await writeFile(join(dir, "A.txt"), "");
    expect(await files.list("")).toEqual([
      { name: "A.txt", kind: "file" },
      { name: "a", kind: "dir" },
      { name: "b.txt", kind: "file" },
    ]);
    expect(await files.list("nope")).toEqual([]);
  });

  it("removes files and trees, and is quiet when already gone", async () => {
    await files.writeText("d/f.txt", "x");
    await files.remove("d");
    expect(await files.exists("d")).toBe(false);
    await files.remove("d");
  });

  it("exists tells files and folders from nothing", async () => {
    await files.writeText("d/f.txt", "x");
    expect(await files.exists("d")).toBe(true);
    expect(await files.exists("d/f.txt")).toBe(true);
    expect(await files.exists("d/g.txt")).toBe(false);
  });

  it("rejects paths that leave the home folder", async () => {
    await expect(files.readText("../x")).rejects.toThrow(/^ESCAPE:/);
    await expect(files.writeText("/etc/x", "")).rejects.toThrow(/^ESCAPE:/);
    await expect(files.remove("a/../..")).rejects.toThrow(/^ESCAPE:/);
  });

  it("refuses to remove the home folder itself", async () => {
    await expect(files.remove("")).rejects.toThrow(/^EINVAL:/);
  });

  it("refuses symlinks that lead out of the home folder", async () => {
    const outside = await mkdtemp(join(tmpdir(), "jukpo-outside-"));
    try {
      await writeFile(join(outside, "secret.txt"), "s");
      await symlink(outside, join(dir, "link"));
      await symlink(join(outside, "secret.txt"), join(dir, "file-link"));
      await symlink(join(outside, "missing"), join(dir, "dangling"));
      await expect(files.readText("link/secret.txt")).rejects.toThrow(/^ESCAPE:/);
      await expect(files.readText("file-link")).rejects.toThrow(/^ESCAPE:/);
      await expect(files.writeText("link/new.txt", "x")).rejects.toThrow(/^ESCAPE:/);
      await expect(files.writeText("dangling/new.txt", "x")).rejects.toThrow(/^ESCAPE:/);
      await expect(files.list("link")).rejects.toThrow(/^ESCAPE:/);
      expect(await readdir(outside)).toEqual(["secret.txt"]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("follows symlinks that stay inside", async () => {
    await files.writeText("real/a.txt", "a");
    await symlink(join(dir, "real"), join(dir, "alias"));
    expect(await files.readText("alias/a.txt")).toBe("a");
  });

  it("errors carry a code and the relative path, never the absolute one", async () => {
    await files.writeText("f", "x");
    const err = await files.list("f/../../..").catch((e: Error) => e);
    expect(String((err as Error).message)).not.toContain(dir);
    await mkdir(join(dir, "ro"), { mode: 0o500 });
    if (process.getuid?.() !== 0) {
      const e2 = await files.writeText("ro/x.txt", "x").catch((e: Error) => e);
      expect((e2 as Error).message).toBe("EACCES: writeText ro/x.txt");
    }
  });

  it("keeps .tmp hidden and reserved, and clearTemp empties it", async () => {
    await files.writeText("a.txt", "a");
    expect(await files.list("")).toEqual([{ name: "a.txt", kind: "file" }]);
    await expect(files.readText(".tmp/x")).rejects.toThrow(/^RESERVED:/);
    await writeFile(join(dir, ".tmp", "stale.tmp"), "half");
    await clearTemp(dir);
    expect(await readdir(dir)).toEqual(["a.txt"]);
  });
});

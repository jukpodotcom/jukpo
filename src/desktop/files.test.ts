import { mkdtemp, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFiles } from "./files";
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
    await expect(files.readText("../x")).rejects.toThrow(/leaves the home folder/);
    await expect(files.writeText("/etc/x", "")).rejects.toThrow(/leaves the home folder/);
    await expect(files.remove("a/../..")).rejects.toThrow(/leaves the home folder/);
  });

  it("refuses to remove the home folder itself", async () => {
    await expect(files.remove("")).rejects.toThrow(/home folder/);
  });
});

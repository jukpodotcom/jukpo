import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { candidates, findExecutable } from "./executables";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "jukpo-exe-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const put = async (folder: string, name: string, mode = 0o755) => {
  await mkdir(folder, { recursive: true });
  const file = join(folder, name);
  await writeFile(file, "#!/bin/sh\n");
  await chmod(file, mode);
  return file;
};

describe("finding a CLI", () => {
  it("tries the PATH in order, then the CLI's usual folders in order", () => {
    expect(candidates("claude", { path: "/a:/b", home: "/h", platform: "linux" })).toEqual([
      "/a/claude", "/b/claude", "/h/.local/bin/claude", "/h/.claude/local/claude", "/h/.npm-global/bin/claude",
    ]);
    expect(candidates("codex", { path: "", home: "/h", platform: "darwin" })).toEqual([
      "/h/.local/bin/codex", "/h/.npm-global/bin/codex", "/h/AppData/Roaming/npm/codex", "/opt/homebrew/bin/codex", "/usr/local/bin/codex",
    ]);
    expect(candidates("agy", { path: "/a", home: "/h", platform: "linux" })).toEqual(["/a/agy", "/h/.local/bin/agy", "/h/AppData/Local/agy/bin/agy"]);
  });

  it("on Windows looks for .exe only, with backslashes", () => {
    expect(candidates("claude", { path: "C:\\bin;D:\\tools", home: "C:\\Users\\a", platform: "win32" })).toEqual([
      "C:\\bin\\claude.exe", "D:\\tools\\claude.exe", "C:\\Users\\a\\.local\\bin\\claude.exe", "C:\\Users\\a\\.claude\\local\\claude.exe", "C:\\Users\\a\\.npm-global\\bin\\claude.exe",
    ]);
  });

  it("the first folder on the PATH with the program wins over a usual folder", async () => {
    const first = await put(join(root, "first"), "claude");
    await put(join(root, "second"), "claude");
    await put(join(root, "home", ".local", "bin"), "claude");
    expect(findExecutable("claude", { path: [join(root, "none"), join(root, "first"), join(root, "second")].join(":"), home: join(root, "home"), platform: "linux" })).toBe(first);
  });

  it("falls back to a usual folder when the PATH has none, and null when nothing is there", async () => {
    const usual = await put(join(root, "home", ".claude", "local"), "claude");
    expect(findExecutable("claude", { path: join(root, "empty"), home: join(root, "home"), platform: "linux" })).toBe(usual);
    expect(findExecutable("agy", { path: join(root, "empty"), home: join(root, "home"), platform: "linux" })).toBeNull();
  });

  it("skips a file that is not executable and a folder with the program's name", async () => {
    await put(join(root, "a"), "claude", 0o644);
    await mkdir(join(root, "b", "claude"), { recursive: true });
    const good = await put(join(root, "c"), "claude");
    expect(findExecutable("claude", { path: ["a", "b", "c"].map((d) => join(root, d)).join(":"), home: root, platform: "linux" })).toBe(good);
  });
});

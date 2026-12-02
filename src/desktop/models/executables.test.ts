import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { candidates, childPath, findExecutable, newestFirst } from "./executables";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "jukpo-exe-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const windows = process.platform === "win32";
/** Paths compared with one separator, for tests that read real folders through the POSIX rules. */
const slashed = (paths: string[]) => paths.map((p) => p.replaceAll("\\", "/"));
/** Puts the CLI `name` in `folder`, as the platform names it (Windows: `.exe`, and no executable bit to set). */
const put = async (folder: string, name: string, mode = 0o755) => {
  await mkdir(folder, { recursive: true });
  const file = join(folder, windows ? `${name}.exe` : name);
  await writeFile(file, "#!/bin/sh\n");
  await chmod(file, mode);
  return file;
};

describe("finding a CLI", () => {
  it("tries the PATH in order, then the CLI's usual folders in order, then the shared ones and macOS's", () => {
    expect(candidates("claude", { path: "/a:/b", home: "/h", platform: "linux" })).toEqual([
      "/a/claude",
      "/b/claude",
      "/h/.local/bin/claude",
      "/h/.claude/local/claude",
      "/h/.npm-global/bin/claude",
      "/h/AppData/Roaming/npm/claude",
      "/h/.volta/bin/claude",
      "/h/.bun/bin/claude",
      "/h/.local/share/pnpm/claude",
      "/opt/homebrew/bin/claude",
      "/usr/local/bin/claude",
    ]);
    expect(candidates("agy", { path: "", home: "/h", platform: "darwin" }).slice(0, 4)).toEqual([
      "/h/.local/bin/agy",
      "/h/AppData/Local/agy/bin/agy",
      "/h/.npm-global/bin/agy",
      "/h/AppData/Roaming/npm/agy",
    ]);
    expect(candidates("codex", { path: "", home: "/h", platform: "darwin" }).slice(-2)).toEqual([
      "/opt/homebrew/bin/codex",
      "/usr/local/bin/codex",
    ]);
  });

  it("also looks in the bins of nvm and fnm, newest version first", async () => {
    const nvm = join(root, "home", ".nvm", "versions", "node");
    await mkdir(join(nvm, "v20.1.0", "bin"), { recursive: true });
    await mkdir(join(nvm, "v22.3.0", "bin"), { recursive: true });
    const list = slashed(candidates("codex", { path: "", home: join(root, "home"), platform: "linux" }));
    const at = (v: string) => list.indexOf(slashed([join(nvm, v, "bin", "codex")])[0]!);
    expect(at("v22.3.0")).toBeGreaterThan(-1);
    expect(at("v22.3.0")).toBeLessThan(at("v20.1.0"));
  });

  it("picks the newest Node by number, not by text (v22 and v10 before v9)", async () => {
    expect(["v9.11.2", "v22.3.0", "v10.0.0", "v22.12.1", "v22.3.10"].sort(newestFirst)).toEqual([
      "v22.12.1",
      "v22.3.10",
      "v22.3.0",
      "v10.0.0",
      "v9.11.2",
    ]);
    const nvm = join(root, "home", ".nvm", "versions", "node");
    for (const v of ["v9.11.2", "v10.0.0", "v18.0.0"]) await mkdir(join(nvm, v, "bin"), { recursive: true });
    const list = slashed(candidates("codex", { path: "", home: join(root, "home"), platform: "linux" }));
    const at = (v: string) => list.indexOf(slashed([join(nvm, v, "bin", "codex")])[0]!);
    expect(at("v18.0.0")).toBeLessThan(at("v10.0.0"));
    expect(at("v10.0.0")).toBeLessThan(at("v9.11.2"));
  });

  it("on Windows looks for .exe, then npm's .cmd shim, folder by folder, with backslashes", () => {
    expect(
      candidates("claude", { path: "C:\\bin;D:\\tools", home: "C:\\Users\\a", platform: "win32" }).slice(0, 6),
    ).toEqual([
      "C:\\bin\\claude.exe",
      "C:\\bin\\claude.cmd",
      "D:\\tools\\claude.exe",
      "D:\\tools\\claude.cmd",
      "C:\\Users\\a\\.local\\bin\\claude.exe",
      "C:\\Users\\a\\.local\\bin\\claude.cmd",
    ]);
  });

  it("a child's PATH starts with the CLI's folder, keeps the PATH it had, and adds where Node usually is", () => {
    const path = childPath("/h/.nvm/versions/node/v22/bin/codex", {
      path: "/usr/bin:/bin",
      home: "/h",
      platform: "linux",
    });
    expect(path.split(":").slice(0, 3)).toEqual(["/h/.nvm/versions/node/v22/bin", "/usr/bin", "/bin"]);
    expect(path).toContain("/opt/homebrew/bin");
    expect(path).toContain("/h/.volta/bin");
    expect(path.split(":").filter((f) => f === "/usr/bin")).toHaveLength(1);
    expect(childPath("C:\\npm\\codex.cmd", { path: "C:\\Windows", home: "C:\\Users\\a", platform: "win32" })).toBe(
      "C:\\npm;C:\\Windows",
    );
  });

  it("the first folder on the PATH with the program wins over a usual folder", async () => {
    const first = await put(join(root, "first"), "claude");
    await put(join(root, "second"), "claude");
    await put(join(root, "home", ".local", "bin"), "claude");
    expect(
      findExecutable("claude", {
        path: [join(root, "none"), join(root, "first"), join(root, "second")].join(delimiter),
        home: join(root, "home"),
        platform: process.platform,
      }),
    ).toBe(first);
  });

  it("falls back to a usual folder when the PATH has none, and null when nothing is there", async () => {
    const usual = await put(join(root, "home", ".claude", "local"), "claude");
    expect(
      findExecutable("claude", { path: join(root, "empty"), home: join(root, "home"), platform: process.platform }),
    ).toBe(usual);
    expect(
      findExecutable("agy", { path: join(root, "empty"), home: join(root, "home"), platform: process.platform }),
    ).toBeNull();
  });

  it(
    "skips a file that is not executable (off Windows, which has no executable " +
      "bit) and a folder with the program's name",
    async () => {
      if (!windows) await put(join(root, "a"), "claude", 0o644);
      await mkdir(join(root, "b", windows ? "claude.exe" : "claude"), { recursive: true });
      const good = await put(join(root, "c"), "claude");
      expect(
        findExecutable("claude", {
          path: ["a", "b", "c"].map((d) => join(root, d)).join(delimiter),
          home: root,
          platform: process.platform,
        }),
      ).toBe(good);
    },
  );
});

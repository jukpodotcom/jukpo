import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import type * as Fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createShell, display, type ShellHost } from "./shell";

/**
 * While `stale` is on, the shell's every look at the disk finds nothing: as if what is there appeared just after it
 * looked. `beforeWrite`, when set, runs once before the next file write: what another writer (a sync client) could do
 * meanwhile.
 */
const looks = vi.hoisted(() => ({ stale: false, beforeWrite: null as null | ((path: string) => Promise<void>) }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof Fs>();
  const missing = () => Promise.reject(Object.assign(new Error("ENOENT: gone"), { code: "ENOENT" }));
  return {
    ...fs,
    stat: (...a: Parameters<typeof fs.stat>) => (looks.stale ? missing() : fs.stat(...a)),
    writeFile: async (...a: Parameters<typeof fs.writeFile>) => {
      const before = looks.beforeWrite;
      looks.beforeWrite = null;
      await before?.(String(a[0]));
      return fs.writeFile(...a);
    },
  };
});

/** A marker the record opens. */
const MARKER = `${JSON.stringify({ format: 1, id: "r_000000000001", created: 1 })}\n`;

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "jukpo-shell-"));
  await mkdir(join(root, "device"));
  await mkdir(join(root, "record"));
  await writeFile(join(root, "record", "jukpo-record.json"), MARKER);
});
afterEach(async () => {
  looks.beforeWrite = null;
  await rm(root, { recursive: true, force: true });
});

function host(over: Partial<ShellHost> = {}): ShellHost & { copied: string[]; opened: string[]; paths: string[] } {
  const spy = { copied: [] as string[], opened: [] as string[], paths: [] as string[] };
  return {
    ...spy,
    version: "1.2.3",
    platform: "darwin",
    device: join(root, "device"),
    record: join(root, "record"),
    problem: null,
    home: root,
    clipboardWrite: (t) => void spy.copied.push(t),
    openExternal: async (u) => void spy.opened.push(u),
    openPath: async (p) => void spy.paths.push(p),
    pickFolder: async () => null,
    ...over,
  };
}

describe("the shell", () => {
  it("says the version and the system in the core's words", async () => {
    expect(await createShell(host()).about()).toEqual({ version: "1.2.3", platform: "macos" });
    expect((await createShell(host({ platform: "win32" })).about()).platform).toBe("windows");
    expect((await createShell(host({ platform: "freebsd" })).about()).platform).toBe("linux");
  });
  it("opens a provider's install guide from the core's table, and nothing for the others", async () => {
    const h = host();
    await createShell(h).openGuide("claude");
    expect(h.opened).toEqual(["https://code.claude.com/docs/en/setup"]);
    await expect(createShell(h).openGuide("openai" as "claude")).rejects.toThrow(/EINVAL/);
  });
  it(
    "copies a provider's install command for this system, nothing else, and " + "opens the record folder in use",
    async () => {
      const h = host();
      await createShell(h).copyInstallCommand("claude");
      await createShell(host({ ...h, platform: "win32" })).copyInstallCommand("claude");
      await expect(createShell(h).copyInstallCommand("openai" as "claude")).rejects.toThrow(/EINVAL/);
      await createShell(h).openRecordFolder();
      expect([h.copied, h.paths]).toEqual([
        ["curl -fsSL https://claude.ai/install.sh | bash", "irm https://claude.ai/install.ps1 | iex"],
        [join(root, "record")],
      ]);
    },
  );
  it("shows the home folder as ~", () => {
    expect(display(join(root, "a", "b"), root)).toBe(join("~", "a", "b"));
    expect(display(root, root)).toBe("~");
    expect(display("/elsewhere", root)).toBe("/elsewhere");
  });
});

describe("choosing where the record is kept", () => {
  it("a cancelled picker changes nothing", async () => {
    const shell = createShell(host());
    expect(await shell.chooseRecordFolder()).toBeNull();
    expect((await shell.storage()).next).toBeNull();
  });
  it("an empty folder is used, and the record is copied there at the next start", async () => {
    const target = join(root, "empty");
    await mkdir(target);
    const shell = createShell(host({ pickFolder: async () => target }));
    expect(await shell.chooseRecordFolder()).toEqual({
      inUse: join("~", "record"),
      next: { where: join("~", "empty"), how: "copies" },
      problem: null,
      notice: null,
      fixedBy: null,
    });
    expect(JSON.parse(await readFile(join(root, "device", "settings.json"), "utf8")).record.next).toBe(target);
    expect((await shell.storage()).next?.how).toBe("copies");
  });
  it("a folder that holds a record is used as it is", async () => {
    const target = join(root, "synced");
    await mkdir(target);
    await writeFile(join(target, "jukpo-record.json"), MARKER);
    expect((await createShell(host({ pickFolder: async () => target })).chooseRecordFolder())?.next).toEqual({
      where: join("~", "synced"),
      how: "uses-existing",
    });
  });
  it("any other folder gets Jukpo/ inside it", async () => {
    const target = join(root, "docs");
    await mkdir(target);
    await writeFile(join(target, "notes.txt"), "x");
    expect((await createShell(host({ pickFolder: async () => target })).chooseRecordFolder())?.next).toEqual({
      where: join("~", "docs", "Jukpo"),
      how: "copies-into-jukpo",
    });
  });
  it("a folder whose Jukpo/ holds other files is refused, as the start would refuse it, and is not saved", async () => {
    const target = join(root, "docs");
    await mkdir(join(target, "Jukpo"), { recursive: true });
    await writeFile(join(target, "Jukpo", "other.txt"), "x");
    const shell = createShell(host({ pickFolder: async () => target }));
    await expect(shell.chooseRecordFolder()).rejects.toThrow(/^EOCCUPIED: /);
    expect((await shell.storage()).next).toBeNull();
    // Chosen while it was usable, then filled: the preview says what the start will do.
    await rm(join(target, "Jukpo"), { recursive: true });
    await shell.chooseRecordFolder();
    await mkdir(join(target, "Jukpo"));
    await writeFile(join(target, "Jukpo", "other.txt"), "x");
    expect((await shell.storage()).next).toEqual({ where: join("~", "docs", "Jukpo"), how: "refused" });
  });
  it("a folder that cannot be read is refused by a code, never with a place on this computer", async () => {
    const target = join(root, "locked");
    await mkdir(target);
    const shell = createShell(host({ pickFolder: async () => target }));
    await shell.chooseRecordFolder();
    await chmod(target, 0o000);
    try {
      expect((await shell.storage()).next).toEqual({ where: join("~", "locked"), how: "refused" });
      const error = await shell.chooseRecordFolder().catch((e: unknown) => e as Error);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/^EACCES: /);
      expect((error as Error).message).not.toContain(root);
    } finally {
      await chmod(target, 0o755);
    }
  });
  it("a choice can be cancelled, and the record stays where it was", async () => {
    const target = join(root, "empty");
    await mkdir(target);
    const shell = createShell(host({ pickFolder: async () => target }));
    await shell.chooseRecordFolder();
    expect((await shell.cancelRecordFolder()).next).toBeNull();
    expect((await shell.storage()).next).toBeNull();
    expect((await shell.cancelRecordFolder()).next).toBeNull(); // nothing to cancel is not an error
  });
  it("when the record's place is fixed from outside, nothing can be chosen, and the picker is not opened", async () => {
    let opened = false;
    const shell = createShell(
      host({ fixedBy: "JUKPO_HOME", pickFolder: async () => ((opened = true), join(root, "x")) }),
    );
    expect((await shell.storage()).fixedBy).toBe("JUKPO_HOME");
    await expect(shell.chooseRecordFolder()).rejects.toThrow(/EFIXED.*JUKPO_HOME/);
    expect(opened).toBe(false);
  });
  it(
    "when the record cannot be opened, only a folder that holds a record can be " + "chosen: there is nothing to copy",
    async () => {
      const problem = { code: "RECORD_MISSING", message: "the folder is missing" } as const;
      const empty = join(root, "empty");
      await mkdir(empty);
      await expect(createShell(host({ problem, pickFolder: async () => empty })).chooseRecordFolder()).rejects.toThrow(
        /ENORECORD/,
      );
      expect((await createShell(host({ problem })).storage()).next).toBeNull();
      const synced = join(root, "synced");
      await mkdir(synced);
      await writeFile(join(synced, "jukpo-record.json"), MARKER);
      expect(
        (await createShell(host({ problem, pickFolder: async () => synced })).chooseRecordFolder())?.next?.how,
      ).toBe("uses-existing");
    },
  );
  it("tells of a move that failed at the start", async () => {
    expect((await createShell(host({ notice: "The record was not moved" })).storage()).notice).toBe(
      "The record was not moved",
    );
  });
  it("says why the record cannot be opened, if it cannot", async () => {
    const shell = createShell(host({ problem: { code: "RECORD_MISSING", message: "the folder is missing" } }));
    expect((await shell.storage()).problem).toBe("the folder is missing");
  });
});

describe("exporting notes", () => {
  const files = [
    { name: "space.md", text: "# Stoicism\n" },
    { name: "Dichotomy.md", text: "# Dichotomy\n\nx" },
  ];
  it("writes the files into a new folder inside the one the learner picked, and says where, with ~", async () => {
    const picked: string[] = [];
    const shell = createShell(host({ pickFolder: async (title) => (picked.push(title), root) }));
    expect(await shell.exportNotes("Stoicism", files)).toBe(join("~", "Stoicism"));
    expect(await readFile(join(root, "Stoicism", "Dichotomy.md"), "utf8")).toBe("# Dichotomy\n\nx");
    expect(picked).toEqual(["Choose where to put the exported notes"]);
  });
  it(
    "never writes into a folder that is there: the next one is numbered, and " + "what was there is untouched",
    async () => {
      await mkdir(join(root, "Stoicism"));
      await writeFile(join(root, "Stoicism", "space.md"), "mine");
      const shell = createShell(host({ pickFolder: async () => root }));
      expect(await shell.exportNotes("Stoicism", files)).toBe(join("~", "Stoicism 2"));
      expect(await readFile(join(root, "Stoicism", "space.md"), "utf8")).toBe("mine");
      expect(await readFile(join(root, "Stoicism 2", "space.md"), "utf8")).toBe("# Stoicism\n");
    },
  );
  it(
    "never replaces a folder that appears after any look at the disk: what is " + "published cannot overwrite",
    async () => {
      await mkdir(join(root, "Stoicism"));
      const before = (await stat(join(root, "Stoicism"))).ino;
      const shell = createShell(host({ pickFolder: async () => root }));
      looks.stale = true;
      const where = await shell.exportNotes("Stoicism", files).finally(() => (looks.stale = false));
      expect(where).toBe(join("~", "Stoicism 2"));
      expect((await stat(join(root, "Stoicism"))).ino).toBe(before);
      expect(await readdir(join(root, "Stoicism"))).toEqual([]);
    },
  );
  it("every Space's notes go in a folder each, one level under the export's", async () => {
    const shell = createShell(host({ pickFolder: async () => root }));
    expect(
      await shell.exportNotes("Jukpo notes", [
        { name: "A/space.md", text: "a" },
        { name: "B/space.md", text: "b" },
        { name: "index.md", text: "i" },
      ]),
    ).toBe(join("~", "Jukpo notes"));
    expect(await readFile(join(root, "Jukpo notes", "B", "space.md"), "utf8")).toBe("b");
    await expect(shell.exportNotes("F", [{ name: "A/B/c.md", text: "" }])).rejects.toThrow(/EINVAL/);
  });
  it("a cancelled picker writes nothing", async () => {
    expect(await createShell(host()).exportNotes("Stoicism", files)).toBeNull();
  });
  // A read-only folder is a POSIX mode: Windows ignores it, so there the export cannot fail this way.
  it.skipIf(process.platform === "win32")(
    "a failure carries a code and a relative name, never a place on this computer, and leaves nothing behind",
    async () => {
      const target = join(root, "readonly");
      await mkdir(target);
      await chmod(target, 0o500);
      const shell = createShell(host({ pickFolder: async () => target }));
      const error = await shell.exportNotes("Stoicism", files).then(
        () => null,
        (e: Error) => e.message,
      );
      await chmod(target, 0o700);
      // (a user that may write anywhere, as root, cannot fail this way)
      if (error !== null) {
        expect(error).toMatch(/^E[A-Z]+: Stoicism$/);
        expect(error).not.toContain(root);
      }
      expect((await readdir(target)).length).toBe(0);
    },
  );
  it(
    "a failure half-way removes only what this export wrote, never a file " + "another writer put there meanwhile",
    async () => {
      const shell = createShell(host({ pickFolder: async () => root }));
      const theirs = join(root, "Stoicism", "Dichotomy.md");
      looks.beforeWrite = async () => {
        looks.beforeWrite = async (path) => {
          if (path === theirs) await writeFile(theirs, "theirs");
        };
      };
      await expect(shell.exportNotes("Stoicism", files)).rejects.toThrow(/^EEXIST: Stoicism\/Dichotomy\.md$/);
      expect(await readdir(join(root, "Stoicism"))).toEqual(["Dichotomy.md"]);
      expect(await readFile(theirs, "utf8")).toBe("theirs");
    },
  );
  it("a folder that cannot be made is a code and the folder's name, not its place", async () => {
    await writeFile(join(root, "blocker"), "");
    const message = await createShell(host({ pickFolder: async () => join(root, "blocker") }))
      .exportNotes("Half", files)
      .then(
        () => "",
        (e: Error) => e.message,
      );
    expect(message).toMatch(/^E[A-Z]+: Half$/);
    expect(message).not.toContain(root);
  });
  it("refuses a name that is a path, or twice (ignoring case), before the picker opens", async () => {
    let opened = false;
    const shell = createShell(host({ pickFolder: async () => ((opened = true), root) }));
    await expect(shell.exportNotes("../x", files)).rejects.toThrow(/EINVAL/);
    await expect(shell.exportNotes("F", [{ name: "../a.md", text: "" }])).rejects.toThrow(/EINVAL/);
    await expect(
      shell.exportNotes("F", [
        { name: "A.md", text: "" },
        { name: "a.MD", text: "" },
      ]),
    ).rejects.toThrow(/EINVAL/);
    expect(opened).toBe(false);
  });
});

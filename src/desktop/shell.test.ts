import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createShell, display, type ShellHost } from "./shell";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "jukpo-shell-"));
  await mkdir(join(root, "device"));
  await mkdir(join(root, "record"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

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
  it("copies a provider's install command for this system, nothing else, and opens the record folder in use", async () => {
    const h = host();
    await createShell(h).copyInstallCommand("claude");
    await createShell(host({ ...h, platform: "win32" })).copyInstallCommand("claude");
    await expect(createShell(h).copyInstallCommand("openai" as "claude")).rejects.toThrow(/EINVAL/);
    await createShell(h).openRecordFolder();
    expect([h.copied, h.paths]).toEqual([["curl -fsSL https://claude.ai/install.sh | bash", "irm https://claude.ai/install.ps1 | iex"], [join(root, "record")]]);
  });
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
    expect(await shell.chooseRecordFolder()).toEqual({ inUse: join("~", "record"), next: { where: join("~", "empty"), how: "copies" }, problem: null });
    expect(JSON.parse(await readFile(join(root, "device", "settings.json"), "utf8")).record.next).toBe(target);
    expect((await shell.storage()).next?.how).toBe("copies");
  });
  it("a folder that holds a record is used as it is", async () => {
    const target = join(root, "synced");
    await mkdir(target);
    await writeFile(join(target, "jukpo-record.json"), "{}");
    expect((await createShell(host({ pickFolder: async () => target })).chooseRecordFolder())?.next).toEqual({ where: join("~", "synced"), how: "uses-existing" });
  });
  it("any other folder gets Jukpo/ inside it", async () => {
    const target = join(root, "docs");
    await mkdir(target);
    await writeFile(join(target, "notes.txt"), "x");
    expect((await createShell(host({ pickFolder: async () => target })).chooseRecordFolder())?.next).toEqual({ where: join("~", "docs", "Jukpo"), how: "copies-into-jukpo" });
  });
  it("says why the record cannot be opened, if it cannot", async () => {
    const shell = createShell(host({ problem: { code: "RECORD_MISSING", message: "the folder is missing" } }));
    expect((await shell.storage()).problem).toBe("the folder is missing");
  });
});

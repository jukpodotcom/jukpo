import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pendingRecordFolder, planRecordMove, requestRecordFolder, preparePlaces } from "./places";

/** Run just after a move's copy is made, before it is checked: what a sync client could do meanwhile. */
const afterCopy = vi.hoisted(() => ({ run: null as null | (() => Promise<void>) }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, cp: async (...args: Parameters<typeof fs.cp>) => (await fs.cp(...args), await afterCopy.run?.()) };
});

let root: string;
let userData: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "jukpo-places-"));
  userData = join(root, "userData");
  await mkdir(userData);
});
afterEach(async () => {
  afterCopy.run = null;
  await rm(root, { recursive: true, force: true });
});

const at = (env: Record<string, string>, platform = "linux", home = "/home/u") =>
  preparePlaces({ env, platform, home, userData });
const settings = (value: unknown) =>
  writeFile(join(userData, "settings.json"), typeof value === "string" ? value : JSON.stringify(value));
const saved = async () => JSON.parse(await readFile(join(userData, "settings.json"), "utf8"));
const defaultRecord = (home: string) => join(home, ".local", "share", "Jukpo", "record");
/** A marker the record opens. */
const MARKER = `${JSON.stringify({ format: 1, id: "r_000000000001", created: 1 })}\n`;

describe("where the folders are", () => {
  it("JUKPO_HOME is the device folder and its record/ the record, ignoring a saved choice", async () => {
    await settings({ record: { path: "/elsewhere" } });
    expect(await at({ JUKPO_HOME: "/x" })).toEqual({
      device: "/x",
      record: join("/x", "record"),
      problem: null,
      notice: null,
    });
  });

  it("an empty JUKPO_HOME counts as unset", async () => {
    expect((await at({ JUKPO_HOME: "" })).record).toBe(defaultRecord("/home/u"));
  });

  it("on Linux, $XDG_DATA_HOME if absolute, else ~/.local/share", async () => {
    expect((await at({ XDG_DATA_HOME: "/data" })).record).toBe(join("/data", "Jukpo", "record"));
    expect((await at({ XDG_DATA_HOME: "relative" })).record).toBe(defaultRecord("/home/u"));
    expect((await at({})).device).toBe(userData);
  });

  it("on macOS and Windows, record/ inside the data folder, never the data folder itself", async () => {
    expect((await at({}, "darwin")).record).toBe(join(userData, "record"));
    expect((await at({}, "win32")).record).toBe(join(userData, "record"));
  });

  it("a first run, with no settings and nothing at the default place, is a fresh record with no problem", async () => {
    const places = await at({});
    expect(places.problem).toBeNull();
  });

  it("empties what a crash left in each folder's .tmp", async () => {
    const home = join(root, "home");
    for (const dir of [home, join(home, "record")]) {
      await mkdir(join(dir, ".tmp"), { recursive: true });
      await writeFile(join(dir, ".tmp", "half.tmp"), "x");
    }
    expect(await at({ JUKPO_HOME: home })).toMatchObject({ problem: null, notice: null });
    expect((await readdir(home)).sort()).toEqual(["record"]);
    expect(await readdir(join(home, "record"))).toEqual([]);
  });

  // A folder that may not be written is a POSIX mode: Windows ignores it, and root may remove anything.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "what a crash left in .tmp that cannot be removed does not stop the start: " +
      "the record opens, and the notice says so by a code",
    async () => {
      const home = join(root, "home");
      const stuck = join(home, "record", ".tmp", "stuck");
      await mkdir(stuck, { recursive: true });
      await writeFile(join(stuck, "half.tmp"), "x");
      await chmod(stuck, 0o500);
      try {
        const places = await at({ JUKPO_HOME: home });
        expect(places).toMatchObject({ record: join(home, "record"), problem: null });
        expect(places.notice).toMatch(/EACCES/);
        expect(places.notice).not.toContain(root);
      } finally {
        await chmod(stuck, 0o755);
      }
    },
  );
});

describe("a saved record path that is not an absolute path", () => {
  it(
    "a relative path, a non-string or a record that is not an object is damaged " +
      "settings, never a quiet fall back to the default",
    async () => {
      for (const record of [
        { path: "~/Dropbox/Jukpo" },
        { path: "rel" },
        { path: 5 },
        { path: null },
        "oops",
        [1],
        { next: "rel" },
      ]) {
        await settings({ format: 1, record });
        const places = await at({});
        expect(places.problem?.code, JSON.stringify(record)).toBe("SETTINGS_DAMAGED");
      }
      await settings({ format: 1, record: {} });
      expect((await at({})).problem).toBeNull();
    },
  );
});

describe("a saved record folder is never replaced by an empty record", () => {
  it("uses a saved folder that holds a record", async () => {
    const saved = join(root, "Sync", "Jukpo");
    await mkdir(saved, { recursive: true });
    await writeFile(join(saved, "jukpo-record.json"), MARKER);
    await settings({ format: 1, record: { path: saved } });
    expect(await at({})).toEqual({ device: userData, record: saved, problem: null, notice: null });
  });

  it("refuses a saved folder that is missing (a drive not mounted), and makes nothing there", async () => {
    const gone = join(root, "Sync", "Jukpo");
    await settings({ format: 1, record: { path: gone } });
    const places = await at({});
    expect(places.problem?.code).toBe("RECORD_MISSING");
    expect(places.problem?.message).not.toContain(root);
    await expect(readdir(join(root, "Sync"))).rejects.toThrow();
  });

  it("refuses a saved folder without jukpo-record.json (an empty mount point)", async () => {
    const empty = join(root, "Sync");
    await mkdir(empty);
    await settings({ format: 1, record: { path: empty } });
    expect((await at({})).problem?.code).toBe("NOT_A_RECORD");
    expect(await readdir(empty)).toEqual([]);
  });

  it("refuses to start on a settings.json that does not parse, and leaves it alone", async () => {
    await settings("{ nope");
    const places = await at({});
    expect(places.problem?.code).toBe("SETTINGS_DAMAGED");
    expect(await readFile(join(userData, "settings.json"), "utf8")).toBe("{ nope");
    await settings("[1]");
    expect((await at({})).problem?.code).toBe("SETTINGS_DAMAGED");
  });

  it(
    "a settings.json that cannot be read is a problem said by its code: nothing " +
      "is opened or changed, and nothing is pending",
    async () => {
      // A folder where the file should be cannot be read on any system, whoever runs the test.
      await mkdir(join(userData, "settings.json"));
      const places = await at({});
      expect(places).toMatchObject({
        device: userData,
        record: defaultRecord("/home/u"),
        notice: null,
        problem: { code: "SETTINGS_UNREADABLE" },
      });
      expect(places.problem?.message).toMatch(/^EISDIR: /);
      expect(places.problem?.message).not.toContain(root);
      expect(await pendingRecordFolder(userData)).toBeNull();
      expect(await readdir(join(userData, "settings.json"))).toEqual([]);
    },
  );
});

describe("moving the record happens at start, before anything opens", () => {
  const current = () => join(root, "current");
  beforeEach(async () => {
    await mkdir(join(current(), "spaces", "s_x"), { recursive: true });
    await writeFile(join(current(), "jukpo-record.json"), MARKER);
    await writeFile(join(current(), "spaces", "s_x", "note.md"), "mine");
    await settings({ format: 1, appearance: { theme: "dark" }, future: [1], record: { path: current(), other: true } });
  });
  const move = async (to: string) => {
    await requestRecordFolder(userData, to);
    return at({});
  };

  it("a request only saves the request; nothing moves until start", async () => {
    const target = join(root, "new");
    await requestRecordFolder(userData, target);
    expect((await saved()).record).toEqual({ path: current(), other: true, next: target });
    await expect(readdir(target)).rejects.toThrow();
  });

  it("uses a folder that already holds a record as it is, and changes nothing in it", async () => {
    const synced = join(root, "Dropbox");
    await mkdir(synced);
    await writeFile(join(synced, "jukpo-record.json"), MARKER);
    const places = await move(synced);
    expect(places).toMatchObject({ record: synced, problem: null, notice: null });
    expect(await readdir(synced)).toEqual(["jukpo-record.json"]);
  });

  it(
    "refuses a folder whose jukpo-record.json does not parse, as the record " +
      "would, and keeps the record where it was",
    async () => {
      const synced = join(root, "Dropbox");
      await mkdir(synced);
      await writeFile(join(synced, "jukpo-record.json"), "{}");
      expect(await planRecordMove(userData, current(), synced)).toMatchObject({ kind: "refuse", code: "EDAMAGED" });
      const places = await move(synced);
      expect(places).toMatchObject({ record: current(), problem: null });
      expect(places.notice).toMatch(/EDAMAGED/);
      expect((await saved()).record).toEqual({ path: current(), other: true });
      expect(await readdir(synced)).toEqual(["jukpo-record.json"]);
    },
  );

  it("refuses a folder whose jukpo-record.json is a link, which the record would not follow", async () => {
    const synced = join(root, "Dropbox");
    await mkdir(synced);
    await writeFile(join(root, "elsewhere.json"), MARKER);
    await symlink(join(root, "elsewhere.json"), join(synced, "jukpo-record.json"));
    expect(await planRecordMove(userData, current(), synced)).toMatchObject({ kind: "refuse", code: "ESCAPE" });
    const places = await move(synced);
    expect(places).toMatchObject({ record: current(), problem: null });
    expect(places.notice).toMatch(/ESCAPE/);
  });

  it("refuses a folder that is or holds the device folder, by its real place, but takes one inside it", async () => {
    await writeFile(join(root, "jukpo-record.json"), MARKER);
    await symlink(root, join(current(), "link"));
    for (const chosen of [root, join(current(), "link")])
      expect(await planRecordMove(userData, current(), chosen), chosen).toMatchObject({
        kind: "refuse",
        code: "EDEVICE",
      });
    await writeFile(join(userData, "jukpo-record.json"), MARKER);
    expect(await planRecordMove(userData, current(), userData)).toMatchObject({ kind: "refuse", code: "EDEVICE" });
    expect(await planRecordMove(userData, current(), join(userData, "record"))).toMatchObject({
      kind: "copy",
      where: join(userData, "record"),
    });
    const places = await move(root);
    expect(places).toMatchObject({ record: current(), problem: null });
    expect(places.notice).toMatch(/EDEVICE/);
  });

  it("refuses to start on a saved record that is or holds the device folder, by its real place", async () => {
    await writeFile(join(root, "jukpo-record.json"), MARKER);
    await symlink(userData, join(current(), "link"));
    await writeFile(join(userData, "jukpo-record.json"), MARKER);
    for (const path of [root, userData, join(current(), "link")]) {
      await settings({ format: 1, record: { path } });
      const places = await at({});
      expect(places.problem?.code, path).toBe("RECORD_HOLDS_DEVICE");
      expect(places.problem?.message).not.toContain(root);
    }
  });

  it("refuses a copy whose text no longer matches the original, even at the same length", async () => {
    const target = join(root, "new");
    afterCopy.run = () => writeFile(join(current(), "spaces", "s_x", "note.md"), "MINE");
    const places = await move(target);
    expect(places).toMatchObject({ record: current(), problem: null });
    expect(places.notice).toMatch(/EMISMATCH/);
    await expect(readdir(target)).rejects.toThrow();
  });

  it(
    "copies the record into an empty or missing folder, keeping the old one, " + "and keeps the other settings",
    async () => {
      const empty = join(root, "new");
      await mkdir(empty);
      expect((await move(empty)).record).toBe(empty);
      expect(await readFile(join(empty, "spaces", "s_x", "note.md"), "utf8")).toBe("mine");
      expect(await readdir(join(current(), "spaces"))).toEqual(["s_x"]);
      expect(await saved()).toEqual({
        format: 1,
        appearance: { theme: "dark" },
        future: [1],
        record: { path: empty, other: true },
      });
      expect((await readdir(root)).filter((n) => n.startsWith("."))).toEqual([]);
    },
  );

  it(
    "copies every file the record can name, a nested .tmp too, and leaves out " + "only its own reserved .tmp",
    async () => {
      await mkdir(join(current(), "spaces", "s_x", ".tmp"), { recursive: true });
      await writeFile(join(current(), "spaces", "s_x", ".tmp", "draft.md"), "kept");
      await mkdir(join(current(), ".TMP"), { recursive: true });
      await writeFile(join(current(), ".TMP", "half.tmp"), "x");
      const target = join(root, "new");
      const places = await move(target);
      expect(places).toMatchObject({ record: target, problem: null, notice: null });
      expect(await readFile(join(target, "spaces", "s_x", ".tmp", "draft.md"), "utf8")).toBe("kept");
      expect((await readdir(target)).sort()).toEqual(["jukpo-record.json", "spaces"]);
    },
  );

  it("puts a Jukpo/ folder inside any other folder", async () => {
    const docs = join(root, "Documents");
    await mkdir(docs);
    await writeFile(join(docs, "thesis.txt"), "mine");
    expect((await move(docs)).record).toBe(join(docs, "Jukpo"));
    expect((await readdir(docs)).sort()).toEqual(["Jukpo", "thesis.txt"]);
  });

  it("a move that cannot be done leaves the record where it was and says why", async () => {
    const docs = join(root, "Documents");
    await mkdir(join(docs, "Jukpo"), { recursive: true });
    await writeFile(join(docs, "Jukpo", "other.txt"), "x");
    await writeFile(join(docs, "a.txt"), "x");
    const places = await move(docs);
    expect(places).toMatchObject({ record: current(), problem: null });
    expect(places.notice).toContain("not a record");
    expect((await saved()).record).toEqual({ path: current(), other: true });
    const inside = await move(join(current(), "spaces"));
    expect(inside.notice).toContain("must not contain each other");
  });

  it("a move that fails on the disk says so by a code, never with a place on this computer", async () => {
    const locked = join(root, "locked");
    await mkdir(locked);
    await writeFile(join(locked, "a.txt"), "x");
    await chmod(locked, 0o000);
    try {
      const places = await move(locked);
      expect(places).toMatchObject({ record: current(), problem: null });
      expect(places.notice).toMatch(/EACCES/);
      expect(places.notice).not.toContain(root);
    } finally {
      await chmod(locked, 0o755);
    }
    await chmod(join(current(), "spaces", "s_x", "note.md"), 0o000);
    const failed = await move(join(root, "new"));
    expect(failed).toMatchObject({ record: current(), problem: null });
    expect(failed.notice).toMatch(/EACCES/);
    expect(failed.notice).not.toContain(root);
    expect((await saved()).record).toEqual({ path: current(), other: true });
    expect((await readdir(root)).filter((n) => n.startsWith("."))).toEqual([]);
  });

  it("a move with no record to copy (a drive not mounted) makes no new record", async () => {
    await settings({ format: 1, record: { path: join(root, "unplugged") } });
    const target = join(root, "new");
    const places = await move(target);
    expect(places.problem?.code).toBe("RECORD_MISSING");
    await expect(readdir(target)).rejects.toThrow();
  });

  it("refuses a relative path, and never overwrites a settings file that does not parse", async () => {
    await expect(requestRecordFolder(userData, "rel")).rejects.toThrow(/^EINVAL:/);
    await settings("{ torn");
    await expect(requestRecordFolder(userData, join(root, "n2"))).rejects.toThrow(/^EDAMAGED:/);
    expect(await readFile(join(userData, "settings.json"), "utf8")).toBe("{ torn");
  });

  it("never removes a folder it did not make, however it is named", async () => {
    const docs = join(root, "Documents");
    await mkdir(join(docs, ".Jukpo.copy-0a1b2c3d", "spaces"), { recursive: true });
    await writeFile(join(docs, ".Jukpo.copy-0a1b2c3d", "spaces", "theirs.md"), "keep");
    await move(docs);
    expect((await readdir(docs)).sort()).toEqual([".Jukpo.copy-0a1b2c3d", "Jukpo"]);
    expect(await readFile(join(docs, ".Jukpo.copy-0a1b2c3d", "spaces", "theirs.md"), "utf8")).toBe("keep");
  });

  it("removes the copy a crashed move was making, as settings.json recorded it, and forgets it", async () => {
    const docs = join(root, "Documents");
    const crashed = join(docs, ".Jukpo.copy-0123456789abcdef");
    await mkdir(join(crashed, "spaces"), { recursive: true });
    await writeFile(join(crashed, ".jukpo-copy-owner"), "0123456789abcdef");
    await writeFile(join(docs, "thesis.txt"), "mine");
    const staging = { path: crashed, id: "0123456789abcdef" };
    await settings({ format: 1, record: { path: current(), next: docs, staging } });
    expect((await at({})).record).toBe(join(docs, "Jukpo"));
    expect((await readdir(docs)).sort()).toEqual(["Jukpo", "thesis.txt"]);
    expect((await saved()).record).toEqual({ path: join(docs, "Jukpo") });
  });

  it("a crashed copy is removed even when no move is asked for any more", async () => {
    const crashed = join(root, ".new.copy-0123456789abcdef");
    await mkdir(crashed);
    await writeFile(join(crashed, ".jukpo-copy-owner"), "0123456789abcdef");
    await settings({ format: 1, record: { path: current(), staging: { path: crashed, id: "0123456789abcdef" } } });
    expect(await at({})).toMatchObject({ record: current(), problem: null, notice: null });
    await expect(readdir(crashed)).rejects.toThrow();
    expect((await saved()).record).toEqual({ path: current() });
  });

  it(
    "never removes a folder a stale or mistaken staging setting names without " +
      "proof it is a copy Jukpo made; it is forgotten",
    async () => {
      const precious = join(root, "Photos");
      await mkdir(precious);
      await writeFile(join(precious, "cat.jpg"), "keep");
      const owned = join(root, ".new.copy-0123456789abcdef");
      await mkdir(owned);
      await writeFile(join(owned, ".jukpo-copy-owner"), "ffffffffffffffff");
      const unproven = join(root, "Documents", ".Jukpo.copy-0123456789abcdef");
      await mkdir(unproven, { recursive: true });
      for (const staging of [
        { path: precious, id: "0123456789abcdef" },
        { path: owned, id: "0123456789abcdef" },
        { path: unproven, id: "0123456789abcdef" },
      ]) {
        await settings({ format: 1, record: { path: current(), next: join(root, "Elsewhere"), staging } });
        expect((await at({})).problem, JSON.stringify(staging)).toBeNull();
        expect((await saved()).record).toEqual({ path: join(root, "Elsewhere") });
      }
      expect(await readFile(join(precious, "cat.jpg"), "utf8")).toBe("keep");
      expect(await readdir(owned)).toEqual([".jukpo-copy-owner"]);
      expect(await readdir(join(root, "Documents"))).toEqual([".Jukpo.copy-0123456789abcdef"]);
    },
  );

  it("a staging setting that is not an absolute path with an id is damaged settings, and removes nothing", async () => {
    const bare = join(root, ".Jukpo.copy-0a1b2c3d");
    await mkdir(bare);
    const wrong = [bare, "rel", { path: "rel", id: "0123456789abcdef" }, { path: join(root, "x"), id: "../x" }, 5];
    for (const staging of wrong) {
      await settings({ format: 1, record: { path: current(), staging } });
      expect((await at({})).problem?.code, JSON.stringify(staging)).toBe("SETTINGS_DAMAGED");
    }
    expect(await readdir(bare)).toEqual([]);
  });

  // A folder whose parent may not be written is a POSIX mode: Windows ignores it, and root may remove anything.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a crashed copy that cannot be removed does not stop the start: it stays " +
      "saved, and no move is made until it is gone",
    async () => {
      const locked = join(root, "locked");
      const crashed = join(locked, ".new.copy-0123456789abcdef");
      await mkdir(crashed, { recursive: true });
      await writeFile(join(crashed, ".jukpo-copy-owner"), "0123456789abcdef");
      const staging = { path: crashed, id: "0123456789abcdef" };
      const next = join(root, "new");
      await settings({ format: 1, record: { path: current(), next, staging } });
      await chmod(locked, 0o500);
      try {
        const places = await at({});
        expect(places).toMatchObject({ record: current(), problem: null });
        expect(places.notice).toMatch(/EACCES/);
        expect(places.notice).not.toContain(root);
        expect((await saved()).record).toEqual({ path: current(), next, staging });
        await expect(readdir(next)).rejects.toThrow();
      } finally {
        await chmod(locked, 0o755);
      }
      expect((await at({})).record).toBe(next);
      expect(await readdir(locked)).toEqual([]);
      expect((await saved()).record).toEqual({ path: next });
    },
  );

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a move whose settings.json cannot be written does not stop the start: the " +
      "record stays, the request stays saved, and the next start tries again",
    async () => {
      const next = join(root, "new");
      await requestRecordFolder(userData, next);
      await chmod(userData, 0o500);
      try {
        const places = await at({});
        expect(places).toMatchObject({ record: current(), problem: null });
        expect(places.notice).toMatch(/EACCES.*The next start tries again/);
        expect(places.notice).not.toContain(root);
        expect((await saved()).record).toEqual({ path: current(), other: true, next });
      } finally {
        await chmod(userData, 0o755);
      }
      expect((await at({})).record).toBe(next);
    },
  );
});

import { mkdtemp, readdir, readFile, rm, writeFile, mkdir, symlink, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearTemp, createDeviceFiles, createRecordFiles, refusingRecordFiles } from "./files";
import type { DeviceFiles, RecordFiles } from "../../core/port";
import { hashText } from "../../core/record/sha256";

let dir: string;
let files: DeviceFiles;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jukpo-files-"));
  files = createDeviceFiles(dir);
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
    expect((await files.list("")).map((e) => [e.name, e.kind])).toEqual([
      ["A.txt", "file"],
      ["a", "dir"],
      ["b.txt", "file"],
    ]);
    expect(await files.list("nope")).toEqual([]);
  });

  it("removes files and trees, and is quiet when already gone", async () => {
    await files.writeText("d/f.txt", "x");
    await files.remove("d");
    expect(await files.stat("d")).toBeNull();
    await files.remove("d");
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

  it("refuses symlinks that stay inside too, so a path is always the file it names", async () => {
    await files.writeText("real/a.txt", "a");
    await symlink(join(dir, "real"), join(dir, "alias"));
    await expect(files.readText("alias/a.txt")).rejects.toThrow(/^ESCAPE:/);
  });

  it("errors carry a code and the relative path, never the absolute one", async () => {
    await files.writeText("f", "x");
    const err = await files.list("f/../../..").catch((e: Error) => e);
    expect(String((err as Error).message)).not.toContain(dir);
    await mkdir(join(dir, "ro"), { mode: 0o500 });
    // (a read-only folder is a POSIX mode: Windows ignores it, and root may write anywhere)
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      const e2 = await files.writeText("ro/x.txt", "x").catch((e: Error) => e);
      expect((e2 as Error).message).toBe("EACCES: writeText ro/x.txt");
    }
  });

  it("keeps .tmp hidden and reserved, and clearTemp empties it", async () => {
    await files.writeText("a.txt", "a");
    expect((await files.list("")).map((e) => e.name)).toEqual(["a.txt"]);
    await expect(files.readText(".tmp/x")).rejects.toThrow(/^RESERVED:/);
    // A file system that ignores case reads ".TMP" as ".tmp", so the port cannot name it in any case.
    for (const odd of [".TMP/x", ".Tmp", "./.tmP/y"])
      await expect(files.writeText(odd, "x"), odd).rejects.toThrow(/^RESERVED:/);
    await writeFile(join(dir, ".tmp", "stale.tmp"), "half");
    await clearTemp(dir);
    expect(await readdir(dir)).toEqual(["a.txt"]);
  });
});

describe("appendText", () => {
  it("creates the file and its folders, and adds to the end", async () => {
    await files.appendText("log/d/2026-11.jsonl", "a\n");
    await files.appendText("log/d/2026-11.jsonl", "b\n");
    expect(await files.readText("log/d/2026-11.jsonl")).toBe("a\nb\n");
  });

  it("starts a new line after a torn last line, never joining it", async () => {
    await writeFile(join(dir, "t.jsonl"), '{"a":1}\n{"b":');
    await files.appendText("t.jsonl", '{"c":3}\n');
    expect(await files.readText("t.jsonl")).toBe('{"a":1}\n{"b":\n{"c":3}\n');
  });

  it("refuses paths that leave the root, like every other operation", async () => {
    await expect(files.appendText("../x", "a")).rejects.toThrow(/^ESCAPE:/);
  });
});

describe("stat and list sizes", () => {
  it("tells a file's size and modified time, a folder, and nothing", async () => {
    await files.writeText("d/f.txt", "héllo");
    const f = await files.stat("d/f.txt");
    expect(f).toMatchObject({ kind: "file", size: 6 });
    expect(Math.abs((f?.modified ?? 0) - Date.now())).toBeLessThan(60_000);
    expect(await files.stat("d")).toMatchObject({ kind: "dir", size: 0 });
    expect(await files.stat("nope")).toBeNull();
    await expect(files.stat("../x")).rejects.toThrow(/^ESCAPE:/);
  });

  it("lists size and modified for each entry, and they change when the file does", async () => {
    await files.writeText("a.txt", "1");
    const [before] = await files.list("");
    await files.appendText("a.txt", "22\n");
    const [after] = await files.list("");
    expect(before).toMatchObject({ name: "a.txt", size: 1 });
    expect(after?.size).toBe(5);
    expect(after).toEqual({ ...(await files.stat("a.txt")), name: "a.txt" });
  });

  it("does not show a link when listing, so nothing of what lies outside the root is told", async () => {
    const outside = await mkdtemp(join(tmpdir(), "jukpo-outside-"));
    try {
      await writeFile(join(outside, "big.txt"), "x".repeat(1000));
      await symlink(join(outside, "big.txt"), join(dir, "l"));
      expect(await files.list("")).toEqual([]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

/** Whether this platform lets the test make a symlink (Windows needs a privilege for one). */
const canLink = await (async () => {
  const probe = await mkdtemp(join(tmpdir(), "jukpo-link-"));
  try {
    await symlink(probe, join(probe, "l"));
    return true;
  } catch {
    return false;
  } finally {
    await rm(probe, { recursive: true, force: true });
  }
})();

describe.skipIf(!canLink)("a symlink under the root, wherever it leads", () => {
  it(
    "cannot reach a device file the renderer may not see: every operation " +
      "through a link is refused, and listing does not show one",
    async () => {
      await writeFile(join(dir, "secrets.json"), '{"key":"sk-dummy"}');
      await writeFile(join(dir, "settings.json"), '{"format":1}');
      await mkdir(join(dir, "drafts"));
      await symlink(join(dir, "secrets.json"), join(dir, "drafts", "peek.json"));
      await symlink(dir, join(dir, "drafts", "up"));
      await writeFile(join(dir, "drafts", "mine.json"), "{}");
      const f = createDeviceFiles(dir, { visible: ["drafts"] });
      const calls: [string, () => Promise<unknown>][] = [
        ["read a linked file", () => f.readText("drafts/peek.json")],
        ["read through a linked folder", () => f.readText("drafts/up/secrets.json")],
        ["stat through a linked folder", () => f.stat("drafts/up/settings.json")],
        ["list a linked folder", () => f.list("drafts/up")],
        ["write through a linked folder", () => f.writeText("drafts/up/settings.json", "{}")],
        ["write a linked file", () => f.writeText("drafts/peek.json", "{}")],
        ["append to a linked file", () => f.appendText("drafts/peek.json", "x")],
        ["append through a linked folder", () => f.appendText("drafts/up/settings.json", "x")],
        ["remove through a linked folder", () => f.remove("drafts/up/secrets.json")],
        ["remove a link", () => f.remove("drafts/peek.json")],
      ];
      for (const [what, call] of calls) await expect(call(), what).rejects.toThrow(/^ESCAPE:/);
      expect((await f.list("drafts")).map((e) => e.name)).toEqual(["mine.json"]);
      expect(await readFile(join(dir, "secrets.json"), "utf8")).toBe('{"key":"sk-dummy"}');
      expect(await readFile(join(dir, "settings.json"), "utf8")).toBe('{"format":1}');
    },
  );

  it(
    "cannot write a marker by hand or into an erased Space's folder through a " + "link, nor erase through one",
    async () => {
      const S = "s_000000000001";
      const record = createRecordFiles(dir);
      await mkdir(join(dir, "erased"));
      await writeFile(join(dir, `erased/${S}.json`), `{"format":1,"space":"${S}"}\n`);
      await mkdir(join(dir, `spaces/${S}/notes`), { recursive: true });
      await writeFile(join(dir, `spaces/${S}/notes/space.md`), "# T\n");
      await symlink(join(dir, `spaces/${S}`), join(dir, "spaces/s_000000000002"));
      await symlink(join(dir, "erased"), join(dir, "inbox"));
      const notes = (await record.stat(`spaces/${S}/notes/space.md`).catch(() => null)) ?? {
        kind: "file" as const,
        size: 4,
        modified: 0,
      };
      const calls: [string, () => Promise<unknown>][] = [
        [
          "append into an erased Space",
          () => record.appendText("spaces/s_000000000002/log/d_000000000001/2026-11.jsonl", "x\n"),
        ],
        [
          "write absent into an erased Space",
          () => record.writeText("spaces/s_000000000002/notes/other.md", "x", "absent"),
        ],
        [
          "write over a version in an erased Space",
          () => record.writeText("spaces/s_000000000002/notes/space.md", "x", { ...notes, hash: hashText("# T\n") }),
        ],
        [
          "write a marker",
          () => record.writeText("inbox/s_000000000003.json", '{"format":1,"space":"s_000000000003"}\n', "absent"),
        ],
        ["read through a link", () => record.readText("spaces/s_000000000002/notes/space.md")],
        ["erase through a link", () => record.eraseSpace("s_000000000002")],
      ];
      for (const [what, call] of calls) await expect(call(), what).rejects.toThrow(/^ESCAPE:/);
      expect(await readdir(join(dir, `spaces/${S}`))).toEqual(["notes"]);
      expect(await readdir(join(dir, `spaces/${S}/notes`))).toEqual(["space.md"]);
      expect(await readdir(join(dir, "erased"))).toEqual([`${S}.json`]);
      expect((await record.list("spaces")).map((e) => e.name)).toEqual([S]);
    },
  );

  it("does not write through a temporary folder that is a link", async () => {
    const outside = await mkdtemp(join(tmpdir(), "jukpo-outside-"));
    try {
      await symlink(outside, join(dir, ".tmp"));
      await expect(files.writeText("a.txt", "x")).rejects.toThrow(/^ESCAPE:/);
      await expect(createRecordFiles(dir).writeText("a.txt", "x", "absent")).rejects.toThrow(/^ESCAPE:/);
      expect(await files.stat("a.txt")).toBeNull();
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe("a root with visible names", () => {
  it("shows and allows only those top-level names", async () => {
    await writeFile(join(dir, "Cookies"), "c");
    await writeFile(join(dir, "secrets.json"), "{}");
    const f = createDeviceFiles(dir, { visible: ["device.json", "drafts"] });
    await f.writeText("device.json", "{}");
    await f.writeText("drafts/a.json", "{}");
    expect((await f.list("")).map((e) => e.name)).toEqual(["device.json", "drafts"]);
    await expect(f.readText("secrets.json")).rejects.toThrow(/^DENIED:/);
    await expect(f.writeText("Cookies", "x")).rejects.toThrow(/^DENIED:/);
    await expect(f.appendText("Preferences", "x")).rejects.toThrow(/^DENIED:/);
    expect(await f.stat("drafts/a.json")).toMatchObject({ kind: "file" });
  });
});

describe("the record's files", () => {
  let record: RecordFiles;
  beforeEach(() => {
    record = createRecordFiles(dir);
  });

  it("writes a file that is absent, and refuses when something is there, whole and untouched", async () => {
    expect(await record.writeText("lessons/i/h.md", "one", "absent")).toBe(true);
    expect(await record.readText("lessons/i/h.md")).toBe("one");
    expect(await record.writeText("lessons/i/h.md", "two", "absent")).toBe(false);
    expect(await record.readText("lessons/i/h.md")).toBe("one");
    expect(await readdir(join(dir, ".tmp"))).toEqual([]);
  });

  it("two writes of an absent file at once: one wins, the other is refused", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => record.writeText("n.md", `text ${i}`, "absent")),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const won = results.findIndex(Boolean);
    expect(await record.readText("n.md")).toBe(`text ${won}`);
  });

  it("replaces a file only if it is still as it was read: size and modified time", async () => {
    await record.writeText("notes/space.md", "# Stoicism\n", "absent");
    const read = { ...(await record.stat("notes/space.md"))!, hash: hashText("# Stoicism\n") };
    expect(await record.writeText("notes/space.md", "# Stoicism\nmine\n", read)).toBe(true);
    // the same stat again is stale now
    expect(await record.writeText("notes/space.md", "overwritten", read)).toBe(false);
    expect(await record.readText("notes/space.md")).toBe("# Stoicism\nmine\n");
  });

  it("a change that keeps the size but not the modified time is caught, and so is the reverse", async () => {
    await record.writeText("n.md", "aaaa", "absent");
    const read = { ...(await record.stat("n.md"))!, hash: hashText("aaaa") };
    await writeFile(join(dir, "n.md"), "bbbb"); // a sync wrote the same size
    await utimes(join(dir, "n.md"), new Date(Number(read!.modified) + 5000), new Date(Number(read!.modified) + 5000));
    expect(await record.writeText("n.md", "mine", read)).toBe(false);
    const again = { ...(await record.stat("n.md"))!, hash: hashText("bbbb") };
    await writeFile(join(dir, "n.md"), "longer text"); // a sync wrote a different size at the same mtime
    await utimes(join(dir, "n.md"), new Date(again!.modified), new Date(again!.modified));
    expect(await record.writeText("n.md", "mine", again)).toBe(false);
    expect(await readFile(join(dir, "n.md"), "utf8")).toBe("longer text");
  });

  it(
    "a change that keeps both the size and the modified time (a coarse file " +
      "system, a sync that preserves times) is caught by the content hash",
    async () => {
      await record.writeText("n.md", "hello world\n", "absent");
      const stat = (await record.stat("n.md"))!;
      const read = { ...stat, hash: hashText("hello world\n") };
      await writeFile(join(dir, "n.md"), "HELLO WORLD\n");
      await utimes(join(dir, "n.md"), new Date(stat.modified), new Date(stat.modified));
      expect(await record.stat("n.md")).toEqual(stat);
      expect(await record.writeText("n.md", "my edit....\n", read)).toBe(false);
      expect(await readFile(join(dir, "n.md"), "utf8")).toBe("HELLO WORLD\n");
      expect(await record.writeText("n.md", "mine\n", { ...stat, hash: hashText("HELLO WORLD\n") })).toBe(true);
    },
  );

  it("a write expecting a stat is refused when the file is gone, or is a folder", async () => {
    await record.writeText("n.md", "x", "absent");
    const read = { ...(await record.stat("n.md"))!, hash: hashText("x") };
    await rm(join(dir, "n.md"));
    expect(await record.writeText("n.md", "mine", read)).toBe(false);
    expect(await record.stat("n.md")).toBeNull();
  });

  it(
    "a write cut off midway leaves no partial file: the target is absent until " +
      "the rename, and the temporary is cleared at start",
    async () => {
      // A crash after the temporary file was started and before it was put in place:
      await mkdir(join(dir, ".tmp"), { recursive: true });
      await writeFile(join(dir, ".tmp", "cut.tmp"), "half of a less");
      expect(await record.readText("lessons/i/h.md")).toBeNull();
      expect(await record.list("")).toEqual([]);
      await clearTemp(dir);
      expect(await readdir(dir)).toEqual([]);
      expect(await record.writeText("lessons/i/h.md", "whole", "absent")).toBe(true);
    },
  );

  it("appends after a torn line without joining it, and keeps every earlier byte", async () => {
    await writeFile(join(dir, "t.jsonl"), '{"a":1}\n{"b":');
    await record.appendText("t.jsonl", '{"c":3}\n');
    expect(await readFile(join(dir, "t.jsonl"), "utf8")).toBe('{"a":1}\n{"b":\n{"c":3}\n');
  });

  it(
    "refuses paths that leave the root, as any path not spelt as a record path, " +
      "and has no remove or exists to call (only the erasure of a Space, by id)",
    async () => {
      for (const odd of ["../x", "/etc/x", "a/../../x"])
        await expect(record.writeText(odd, "", "absent")).rejects.toThrow(/^UNSAFE:/);
      for (const odd of ["../x", "a\\..\\..\\x"]) await expect(record.readText(odd)).rejects.toThrow(/^UNSAFE:/);
      expect(Object.keys(record).sort()).toEqual(["appendText", "eraseSpace", "list", "readText", "stat", "writeText"]);
    },
  );

  it("a record that must not open refuses every call with its code, and no path", async () => {
    const refused = refusingRecordFiles("RECORD_MISSING", "the folder chosen for the record is missing");
    for (const call of [
      () => refused.readText("a"),
      () => refused.list(""),
      () => refused.stat("a"),
      () => refused.appendText("a", "x"),
      () => refused.writeText("a", "x", "absent"),
      () => refused.eraseSpace("s_000000000001"),
    ]) {
      await expect(call()).rejects.toThrow(/^RECORD_MISSING:/);
    }
  });
});

describe("erasing a Space from the record", () => {
  const S = "s_000000000001";
  const line = (kind: string, h: number) =>
    JSON.stringify({
      id: `e_00000000000${h}`,
      kind,
      v: 1,
      h: [h, 0],
      dev: "d_000000000001",
      at: h,
      tz: 0,
      map: true,
      space: S,
      ...(kind === "space.create" ? { title: "T" } : {}),
    });
  const seed = async (kinds: string[]) => {
    await mkdir(join(dir, `spaces/${S}/log/d_000000000001`), { recursive: true });
    await mkdir(join(dir, `spaces/${S}/notes`), { recursive: true });
    await writeFile(
      join(dir, `spaces/${S}/log/d_000000000001/2026-11.jsonl`),
      `${kinds.map((k, i) => line(k, i + 1)).join("\n")}\n`,
    );
    await writeFile(join(dir, `spaces/${S}/notes/space.md`), "# T\n");
    await mkdir(join(dir, "spaces/s_000000000002"), { recursive: true });
    await writeFile(join(dir, "spaces/s_000000000002/keep.md"), "kept");
  };

  it("refuses a live Space and anything that is not an id, touching nothing", async () => {
    const record = createRecordFiles(dir);
    await seed(["space.create"]);
    await expect(record.eraseSpace(S)).rejects.toThrow(/^NOT_ARCHIVED: eraseSpace s_000000000001$/);
    for (const bad of ["..", `../${S}`, `spaces/${S}`, "/etc"])
      await expect(record.eraseSpace(bad)).rejects.toThrow(/^INVALID: eraseSpace \(not a Space id\)$/);
    expect(await readdir(join(dir, `spaces/${S}/notes`))).toEqual(["space.md"]);
    expect(await readdir(dir)).not.toContain("erased");
  });

  it(
    "erases a trashed Space's folder after writing its marker, and nothing " + "else; then refuses every write into it",
    async () => {
      const record = createRecordFiles(dir);
      await seed(["space.create", "space.archive"]);
      await record.eraseSpace(S);
      expect(await readdir(join(dir, "spaces"))).toEqual(["s_000000000002"]);
      expect(await readFile(join(dir, "spaces/s_000000000002/keep.md"), "utf8")).toBe("kept");
      expect(await readFile(join(dir, `erased/${S}.json`), "utf8")).toBe(`{"format":1,"space":"${S}"}\n`);
      await expect(record.appendText(`spaces/${S}/log/d_000000000001/2026-11.jsonl`, "x\n")).rejects.toThrow(
        /^ERASED: appendText/,
      );
      await expect(record.writeText(`spaces/${S}/notes/space.md`, "x", "absent")).rejects.toThrow(/^ERASED: writeText/);
      await expect(record.writeText(`erased/s_000000000002.json`, "x", "absent")).rejects.toThrow(/^DENIED: writeText/);
      expect(await readdir(join(dir, "spaces"))).toEqual(["s_000000000002"]);
      // A marker from elsewhere is obeyed whatever this copy's logs say: sync brought the folder back.
      await seed(["space.create"]);
      await record.eraseSpace(S);
      expect(await readdir(join(dir, "spaces"))).toEqual(["s_000000000002"]);
    },
  );

  it("errors name no absolute path", async () => {
    const record = createRecordFiles(dir);
    await seed(["space.create"]);
    const message = await record.eraseSpace(S).then(
      () => "",
      (e: Error) => e.message,
    );
    expect(message).not.toContain(dir);
  });

  it(
    "a path the file system would read otherwise than the erasure rule is " +
      "refused: no marker by hand, no write into an erased Space",
    async () => {
      const record = createRecordFiles(dir);
      await seed(["space.create", "space.archive"]);
      await record.eraseSpace(S);
      const live = "s_000000000002";
      // On POSIX a backslash is part of a name, not a separator, so the file system resolves the ".." after it
      // differently.
      for (const odd of [
        `erased/a\\..\\../../erased/${live}.json`,
        "erased/a\\..\\../b",
        `spaces/a\\..\\../../spaces/${S}/log/d_000000000001/2026-11.jsonl`,
      ]) {
        await expect(record.writeText(odd, `{"format":1,"space":"${live}"}\n`, "absent"), odd).rejects.toThrow(
          /^UNSAFE: writeText/,
        );
        await expect(record.appendText(odd, "x\n"), odd).rejects.toThrow(/^UNSAFE: appendText/);
      }
      expect(await readdir(join(dir, "erased"))).toEqual([`${S}.json`]);
      expect(await readdir(join(dir, "spaces"))).toEqual([live]);
    },
  );
});

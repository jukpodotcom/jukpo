/**
 * The desktop adapter's files: the port's `RecordFiles` and `DeviceFiles` over
 * node:fs, each rooted at one folder. This folder owns the two folders on disk:
 * where they are and how the record is moved (places.ts), the device folder's
 * settings.json and its one writer (settings.ts), and their files (this module).
 *
 * Hides: absolute paths, symlinks, atomic replacement, the check behind a
 * conditional write, and the mapping of "not there" to the port's quiet answers.
 *
 * What a caller may rely on:
 * - A path names the file it spells, so every rule on the spelling (the
 *   visible names, `.tmp`, the erasure rule) is a rule on the file: lexical
 *   escapes (`..`, absolute paths) are refused, and so is any path that goes
 *   through a symlink below the root, wherever the link leads, in every
 *   operation (ESCAPE). The root itself and the folders above it may be links.
 *   Nothing outside the root is touched. The record's files take only a path
 *   spelt as a record path (the core's record-path.ts: no "\", ".", ".." or
 *   empty name), refusing any other (UNSAFE), so the erasure rule and the file
 *   system read one name alike on every platform.
 * - Links below the root are not part of either folder, even one that leads
 *   elsewhere inside it: `list` does not show them, and naming one is
 *   refused. (Hidden rather than failing a listing, so one stray link from a
 *   sync cannot make the whole record unreadable.)
 * - A file system that ignores case reads one name in any case, so `.tmp` is
 *   reserved in every case; the erasure rule compares its names likewise.
 * - Not defended against: a change between the check and the operation, and a
 *   hard link (it is a file of the folder like any other); the home folder is
 *   the user's own.
 * - Failures carry a code and the caller's relative path, never an absolute
 *   path (those would cross the bridge into the renderer): "EACCES: readText a/b".
 * - `appendText` is the one write that is not atomic: it adds to the end
 *   and flushes, so a crash leaves at most a torn last line, which the next
 *   append starts after.
 * - Writes go through `.tmp/` under the root, so `list("")` never shows a
 *   half-written file. A conditional write ("absent") puts the file in place
 *   with a hard link, which fails if the name is taken, so it cannot replace
 *   a file that arrived in between; where links are not possible (some sync
 *   or removable file systems) it checks and renames, leaving a window of
 *   milliseconds. A write that expects a `FileVersion` checks the size, the modified time and the content hash just
 * before the rename.
 * - `.tmp` is reserved: the port cannot name it, and `clearTemp` empties it at
 *   start-up (a crash can leave files there).
 * - The record's one removal is `eraseSpace`, by the rule in the core's
 *   erase.ts: a marker first, then that Space's folder, nothing else. Writes
 *   under `erased/` are refused (DENIED), and so are writes into a Space's
 *   folder once its marker is there (ERASED), so a Space erased elsewhere is
 *   never made again here.
 */
import { link, mkdir, open, readdir, readFile, lstat, rename, rm, stat } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Stats } from "node:fs";
import type { DeviceFiles, DirEntry, Expect, RecordFiles, Stat } from "../../core/port";
import { EraseRefused, eraseSpaceWith, markerPath, writeGuard } from "../../core/record/erase";
import { isRecordPath } from "../../core/record/record-path";
import { isId } from "../../core/ids";

const TEMP = ".tmp";

/** A failure safe to show the renderer: a code and a relative path only. */
export class FilesError extends Error {
  constructor(
    readonly code: string,
    op: string,
    path: string,
  ) {
    super(`${code}: ${op} ${path}`);
    this.name = "FilesError";
  }
}

const codeOf = (e: unknown): string =>
  typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" ? e.code : "EIO";
const isMissing = (e: unknown) => codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR";
const byName = (a: DirEntry, b: DirEntry) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * Whether a root-relative path is under the folder's own `.tmp`: its first name is `.tmp`, in any case. The one rule
 * for what the port cannot name, `list` does not show, and a record move neither copies nor checks.
 */
export const isReserved = (rel: string): boolean => (rel.split(sep)[0] ?? "").toLowerCase() === TEMP;

export async function clearTemp(root: string): Promise<void> {
  await rm(join(resolve(root), TEMP), { recursive: true, force: true });
}

const statOf = (s: Stats): Stat => ({
  kind: s.isDirectory() ? "dir" : "file",
  size: s.isDirectory() ? 0 : s.size,
  modified: Math.floor(s.mtimeMs),
});

const sameStat = (a: Stat, b: Stat) => a.kind === b.kind && a.size === b.size && a.modified === b.modified;
/** The core's hash of a text: the first 128 bits of the SHA-256 of its UTF-8. */
const hashOf = (text: string) => createHash("sha256").update(text, "utf8").digest("hex").slice(0, 32);

/** What the two roots share; `visible`, when given, lists the only top-level names the root can see or touch. */
function createRoot(root: string, visible: ReadonlySet<string> | null) {
  const base = resolve(root);

  /** The absolute path for `path`, after proving it names what it spells: inside the root, and through no link. */
  async function resolveInside(op: string, path: string): Promise<string> {
    const full = resolve(base, path);
    const rel = relative(base, full);
    const escapes = isAbsolute(path) || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
    if (escapes) throw new FilesError("ESCAPE", op, path);
    const top = rel.split(sep)[0] ?? "";
    if (isReserved(rel)) throw new FilesError("RESERVED", op, path);
    if (visible && top !== "" && !visible.has(top)) throw new FilesError("DENIED", op, path);
    await refuseLinks(op, path, rel);
    return full;
  }

  /**
   * Refuses `path` if any segment of `rel` below the root is a symlink (a junction on
   * Windows), checked from the root down; the first missing segment ends the check,
   * since what is made below it is made here, as real folders.
   */
  async function refuseLinks(op: string, path: string, rel: string): Promise<void> {
    let probe = base;
    for (const part of rel.split(sep)) {
      if (part === "") continue;
      probe = join(probe, part);
      const entry = await lstat(probe).catch((e: unknown) => {
        if (isMissing(e)) return null;
        throw e;
      });
      if (!entry) return;
      if (entry.isSymbolicLink()) throw new FilesError("ESCAPE", op, path);
    }
  }

  async function guard<T>(op: string, path: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      throw e instanceof FilesError ? e : new FilesError(codeOf(e), op, path);
    }
  }

  /**
   * Writes `text` to a temporary file in `.tmp/` (never a link), flushed, and hands its path to `place`; the temporary
   * file is gone afterwards.
   */
  async function viaTemp<T>(
    op: string,
    path: string,
    target: string,
    text: string,
    place: (temp: string) => Promise<T>,
  ): Promise<T> {
    await mkdir(dirname(target), { recursive: true });
    const tempDir = join(base, TEMP);
    await refuseLinks(op, path, TEMP);
    await mkdir(tempDir, { recursive: true });
    const temp = join(tempDir, `${randomBytes(8).toString("hex")}.tmp`);
    try {
      const handle = await open(temp, "w");
      try {
        await handle.writeFile(text, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      return await place(temp);
    } finally {
      await rm(temp, { force: true });
    }
  }

  /** Puts the file in place only if nothing is there; false if something is. */
  async function placeIfAbsent(temp: string, target: string): Promise<boolean> {
    try {
      await link(temp, target);
      return true;
    } catch (e) {
      if (codeOf(e) === "EEXIST") return false;
      // No hard links here: check, then rename.
      if (
        await lstat(target).then(
          () => true,
          () => false,
        )
      )
        return false;
      await rename(temp, target);
      return true;
    }
  }

  const files = {
    readText: (path: string) =>
      guard("readText", path, async () => {
        try {
          return await readFile(await resolveInside("readText", path), "utf8");
        } catch (e) {
          if (isMissing(e)) return null;
          throw e;
        }
      }),

    appendText: (path: string, text: string) =>
      guard("appendText", path, async () => {
        const target = await resolveInside("appendText", path);
        await mkdir(dirname(target), { recursive: true });
        // "a+" appends every write wherever we read; reading the last byte tells whether the file ends a line.
        const handle = await open(target, "a+");
        try {
          const { size } = await handle.stat();
          let lead = "";
          if (size > 0) {
            const last = Buffer.alloc(1);
            await handle.read(last, 0, 1, size - 1);
            if (last[0] !== 0x0a) lead = "\n";
          }
          await handle.appendFile(lead + text, "utf8");
          await handle.sync();
        } finally {
          await handle.close();
        }
      }),

    stat: (path: string) =>
      guard("stat", path, async () => {
        try {
          return statOf(await stat(await resolveInside("stat", path)));
        } catch (e) {
          if (isMissing(e)) return null;
          throw e;
        }
      }),

    list: (path: string) =>
      guard("list", path, async () => {
        try {
          const dir = await resolveInside("list", path);
          const names = (await readdir(dir)).filter(
            (name) => !(dir === base && (isReserved(name) || (visible && !visible.has(name)))),
          );
          // What a link is, by lstat, the test the other operations refuse by (readdir's type would also call a
          // Windows placeholder, such as OneDrive's, a link). A link is not shown, nor an entry gone since readdir.
          const entries = await Promise.all(
            names.map(async (name) => ({ name, s: await lstat(join(dir, name)).catch(() => null) })),
          );
          return entries
            .flatMap(({ name, s }): DirEntry[] => (s && !s.isSymbolicLink() ? [{ name, ...statOf(s) }] : []))
            .sort(byName);
        } catch (e) {
          if (isMissing(e)) return [];
          throw e;
        }
      }),
  };

  return { base, files, resolveInside, guard, viaTemp, placeIfAbsent };
}

/** The record's files: a write only if the file is as expected, and no removal but the erasure of one Space. */
export function createRecordFiles(root: string): RecordFiles {
  const { files, resolveInside, guard, viaTemp, placeIfAbsent } = createRoot(root, null);
  /** A read of a path spelt as a record path; any other is refused (a write is refused by `writeGuard` alike). */
  const spelt =
    <T>(op: string, read: (path: string) => Promise<T>) =>
    (path: string): Promise<T> =>
      isRecordPath(path) ? read(path) : Promise.reject(new FilesError("UNSAFE", op, path));
  /**
   * Refuses a write the erasure rule forbids: one not spelt as a record path, any under `erased/`, and any into the
   * folder of a Space with a marker.
   */
  const allowWrite = async (op: string, path: string) => {
    const g = writeGuard(path);
    if (g?.kind === "marker") throw new FilesError("DENIED", op, path);
    if (g?.kind === "unsafe") throw new FilesError("UNSAFE", op, path);
    if (g?.kind === "space" && (await files.stat(markerPath(g.space))) !== null)
      throw new FilesError("ERASED", op, path);
  };
  return {
    readText: spelt("readText", files.readText),
    list: spelt("list", files.list),
    stat: spelt("stat", files.stat),
    appendText: (path: string, text: string) =>
      guard("appendText", path, async () => {
        await allowWrite("appendText", path);
        return files.appendText(path, text);
      }),
    eraseSpace: (space: string) =>
      guard("eraseSpace", isId("s", space) ? space : "(not a Space id)", async () => {
        try {
          await eraseSpaceWith(
            {
              readText: files.readText,
              list: files.list,
              writeAbsent: async (path, text) => {
                const target = await resolveInside("eraseSpace", path);
                return viaTemp("eraseSpace", path, target, text, (temp) => placeIfAbsent(temp, target));
              },
              removeFolder: async (path) => {
                await rm(await resolveInside("eraseSpace", path), { recursive: true, force: true });
              },
            },
            space,
          );
        } catch (e) {
          throw e instanceof EraseRefused
            ? new FilesError(e.code, "eraseSpace", e.code === "INVALID" ? "(not a Space id)" : space)
            : e;
        }
      }),
    writeText: (path: string, text: string, expect: Expect) =>
      guard("writeText", path, async () => {
        await allowWrite("writeText", path);
        const target = await resolveInside("writeText", path);
        return viaTemp("writeText", path, target, text, async (temp) => {
          if (expect === "absent") return placeIfAbsent(temp, target);
          const now = await stat(target).then(statOf, () => null);
          if (!now || !sameStat(now, expect)) return false;
          const text = await readFile(target, "utf8").catch(() => null);
          if (text === null || hashOf(text) !== expect.hash) return false;
          await rename(temp, target);
          return true;
        });
      }),
  };
}

/**
 * The device folder's files, with the plain operations. `visible`, when given,
 * lists the only top-level names the port can see or touch (the device folder
 * holds Chromium's own files and the adapter's secrets, which a renderer must
 * not reach); anything else is refused as DENIED.
 */
export function createDeviceFiles(root: string, options: { visible?: readonly string[] } = {}): DeviceFiles {
  const { base, files, resolveInside, guard, viaTemp } = createRoot(
    root,
    options.visible ? new Set(options.visible) : null,
  );
  return {
    ...files,
    writeText: (path, text) =>
      guard("writeText", path, async () => {
        const target = await resolveInside("writeText", path);
        await viaTemp("writeText", path, target, text, (temp) => rename(temp, target));
      }),
    remove: (path) =>
      guard("remove", path, async () => {
        const target = await resolveInside("remove", path);
        if (target === base) throw new FilesError("EINVAL", "remove", path);
        await rm(target, { recursive: true, force: true });
      }),
  };
}

/**
 * Files that refuse everything, with a code and a message that never carries a
 * path: what the record root is when the record must not be opened (see
 * places.ts), so the core fails to open instead of starting an empty record.
 */
export function refusingRecordFiles(code: string, message: string): RecordFiles {
  const refuse = () => Promise.reject(new Error(`${code}: ${message}`));
  return { readText: refuse, writeText: refuse, appendText: refuse, stat: refuse, list: refuse, eraseSpace: refuse };
}

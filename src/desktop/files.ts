/**
 * The desktop adapter's files: `FilesPort` over node:fs, rooted at one folder.
 *
 * Hides: absolute paths, symlinks, atomic replacement and the mapping of "not
 * there" to the port's quiet answers.
 *
 * What a caller may rely on:
 * - Nothing outside the root is ever touched: lexical escapes (`..`, absolute
 *   paths) and symlinks that lead out are both refused (the deepest existing
 *   ancestor is resolved with realpath and must lie inside the real root).
 *   A concurrent change between that check and the operation is not defended
 *   against; the home folder is the user's own.
 * - Failures carry a code and the caller's relative path, never an absolute
 *   path (those would cross the bridge into the renderer): "EACCES: readText a/b".
 * - Writes go through `.tmp/` under the root, so `list("")` never shows a
 *   half-written file. `.tmp` is reserved: the port cannot name it, and
 *   `clearTemp` empties it at start-up (a crash can leave files there).
 */
import { mkdir, open, readdir, readFile, realpath, lstat, rename, rm, stat } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { DirEntry, FilesPort } from "../core/port";

const TEMP = ".tmp";

/** A failure safe to show the renderer: a code and a relative path only. */
export class FilesError extends Error {
  constructor(readonly code: string, op: string, path: string) {
    super(`${code}: ${op} ${path}`);
    this.name = "FilesError";
  }
}

const codeOf = (e: unknown): string =>
  typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" ? e.code : "EIO";
const isMissing = (e: unknown) => codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR";
const byName = (a: DirEntry, b: DirEntry) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export async function clearTemp(root: string): Promise<void> {
  await rm(join(resolve(root), TEMP), { recursive: true, force: true });
}

export function createFiles(root: string): FilesPort {
  const base = resolve(root);

  /** The absolute path for `path`, after proving it stays inside the real root. */
  async function resolveInside(op: string, path: string): Promise<string> {
    const full = resolve(base, path);
    const rel = relative(base, full);
    const escapes = isAbsolute(path) || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
    if (escapes) throw new FilesError("ESCAPE", op, path);
    if (rel.split(sep)[0] === TEMP) throw new FilesError("RESERVED", op, path);

    let realBase: string;
    try {
      realBase = await realpath(base);
    } catch (e) {
      if (isMissing(e)) return full; // no home folder yet, so no symlinks either
      throw e;
    }
    for (let probe = full; ; probe = dirname(probe)) {
      try {
        const real = await realpath(probe);
        if (real !== realBase && !real.startsWith(realBase + sep)) throw new FilesError("ESCAPE", op, path);
        return full;
      } catch (e) {
        if (e instanceof FilesError) throw e;
        if (!isMissing(e)) throw e;
        // Missing: either nothing is there (look one level up) or a dangling symlink is (refuse it).
        const link = await lstat(probe).catch(() => null);
        if (link) throw new FilesError("ESCAPE", op, path);
        if (dirname(probe) === probe) return full;
      }
    }
  }

  async function guard<T>(op: string, path: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      throw e instanceof FilesError ? e : new FilesError(codeOf(e), op, path);
    }
  }

  return {
    readText: (path) =>
      guard("readText", path, async () => {
        try {
          return await readFile(await resolveInside("readText", path), "utf8");
        } catch (e) {
          if (isMissing(e)) return null;
          throw e;
        }
      }),

    writeText: (path, text) =>
      guard("writeText", path, async () => {
        const target = await resolveInside("writeText", path);
        await mkdir(dirname(target), { recursive: true });
        const tempDir = join(base, TEMP);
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
          await rename(temp, target);
        } catch (e) {
          await rm(temp, { force: true });
          throw e;
        }
      }),

    list: (path) =>
      guard("list", path, async () => {
        try {
          const dir = await resolveInside("list", path);
          const entries = await readdir(dir, { withFileTypes: true });
          return entries
            .filter((e) => !(dir === base && e.name === TEMP))
            .map((e): DirEntry => ({ name: e.name, kind: e.isDirectory() ? "dir" : "file" }))
            .sort(byName);
        } catch (e) {
          if (isMissing(e)) return [];
          throw e;
        }
      }),

    remove: (path) =>
      guard("remove", path, async () => {
        const target = await resolveInside("remove", path);
        if (target === base) throw new FilesError("EINVAL", "remove", path);
        await rm(target, { recursive: true, force: true });
      }),

    exists: (path) =>
      guard("exists", path, async () => {
        try {
          await stat(await resolveInside("exists", path));
          return true;
        } catch (e) {
          if (isMissing(e)) return false;
          throw e;
        }
      }),
  };
}

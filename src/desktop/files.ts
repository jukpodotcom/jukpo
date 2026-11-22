/**
 * The desktop adapter's files: `FilesPort` over node:fs, rooted at one folder.
 *
 * Hides: absolute paths, atomic replacement (write a temp file in the same
 * folder, flush, rename over the target) and the mapping of "not there" to
 * the port's quiet answers. A path that would leave the root rejects, so even
 * a compromised renderer cannot reach outside the home folder through this.
 */
import { mkdir, open, readdir, readFile, rename, rm, stat, unlink } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type { DirEntry, FilesPort } from "../core/port";

export function createFiles(root: string): FilesPort {
  const base = resolve(root);

  function resolveInside(path: string): string {
    const full = resolve(base, path);
    const rel = relative(base, full);
    if (isAbsolute(path) || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new Error(`Path leaves the home folder: ${path}`);
    }
    return full;
  }

  const missing = (e: unknown) =>
    typeof e === "object" && e !== null && "code" in e && (e.code === "ENOENT" || e.code === "ENOTDIR");

  return {
    async readText(path) {
      try {
        return await readFile(resolveInside(path), "utf8");
      } catch (e) {
        if (missing(e)) return null;
        throw e;
      }
    },

    async writeText(path, text) {
      const target = resolveInside(path);
      await mkdir(dirname(target), { recursive: true });
      const temp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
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
        await unlink(temp).catch(() => undefined);
        throw e;
      }
    },

    async list(path) {
      try {
        const entries = await readdir(resolveInside(path), { withFileTypes: true });
        const out: DirEntry[] = entries.map((e) => ({ name: e.name, kind: e.isDirectory() ? "dir" : "file" }));
        return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      } catch (e) {
        if (missing(e)) return [];
        throw e;
      }
    },

    async remove(path) {
      const target = resolveInside(path);
      if (target === base) throw new Error("Refusing to remove the home folder itself");
      await rm(target, { recursive: true, force: true });
    },

    async exists(path) {
      try {
        await stat(resolveInside(path));
        return true;
      } catch (e) {
        if (missing(e)) return false;
        throw e;
      }
    },
  };
}

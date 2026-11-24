import { readdirSync } from "node:fs";
import { join, parse } from "node:path";
import { expect, it } from "vitest";

/** Every module under `dir`, as its path without the extension. */
function modules(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return modules(path);
    const { name, ext } = parse(e.name);
    return /^\.(ts|tsx|mts|cts|js|jsx|mjs)$/.test(ext) ? [join(dir, name)] : [];
  });
}

// macOS and Windows file systems ignore case: "./spaceGraph" and "./SpaceGraph" are one file there,
// so two modules whose names differ only in case break the build on those systems though Linux passes.
it("no two modules differ only in the case of their names", () => {
  const seen = new Map<string, string>();
  const clashes: string[] = [];
  for (const m of [...modules("src"), ...modules("tests")]) {
    const key = m.toLowerCase();
    const other = seen.get(key);
    if (other !== undefined && other !== m) clashes.push(`${other} / ${m}`);
    seen.set(key, m);
  }
  expect(clashes).toEqual([]);
});

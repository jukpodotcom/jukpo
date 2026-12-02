/**
 * Picks the files of a release out of the downloaded build artifacts, and
 * refuses to go on if the release would be missing something. Used by the
 * release job (`node scripts/collect-release.mts artifacts release-files`) and
 * by a test over a fake tree, so what is attached to a release is decided in
 * one place and can be run locally.
 *
 * A release needs every system's update metadata (latest.yml for Windows,
 * latest-mac.yml, latest-linux.yml) and at least one installer of each kind:
 * without them the updater, or a download button, silently does nothing.
 */
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";

const WANTED = /\.(AppImage|deb|dmg|zip|exe|blockmap)$|^latest(-[a-z]+)?\.yml$/;
const REQUIRED = [
  /^latest\.yml$/,
  /^latest-mac\.yml$/,
  /^latest-linux\.yml$/,
  /\.AppImage$/,
  /\.deb$/,
  /\.dmg$/,
  /\.zip$/,
  /\.exe$/,
];

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

/** The files to attach (paths under `dir`); throws naming what is missing or named twice. */
export function releaseFiles(dir: string): string[] {
  const files = walk(dir)
    .filter((f) => WANTED.test(basename(f)))
    .sort();
  const names = files.map((f) => basename(f));
  const missing = REQUIRED.filter((r) => !names.some((n) => r.test(n))).map(String);
  if (missing.length > 0) throw new Error(`the release would be missing files matching: ${missing.join(", ")}`);
  const twice = names.filter((n, i) => names.indexOf(n) !== i);
  if (twice.length > 0) throw new Error(`two files are both called ${[...new Set(twice)].join(", ")}`);
  return files;
}

if (import.meta.main) {
  try {
    const [from, to] = process.argv.slice(2);
    if (!from || !to) throw new Error("usage: collect-release.mts <artifacts folder> <folder to fill>");
    const files = releaseFiles(from);
    mkdirSync(to, { recursive: true });
    for (const f of files) copyFileSync(f, join(to, basename(f)));
    console.log(`${files.length} files for the release:\n${files.map((f) => `  ${basename(f)}`).join("\n")}`);
  } catch (error) {
    console.error(`collect-release: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

/**
 * Finding a provider's CLI, and the folders its child processes need on their
 * PATH. A desktop launch can have a shorter PATH than a terminal, so the PATH
 * is searched first, in order, and then the folders the CLI's own installers
 * use, in order (then, off Windows, /opt/homebrew/bin and /usr/local/bin, and
 * the bins of nvm, fnm, volta and bun); the first regular (and, off Windows,
 * executable) file wins. Pure over its arguments and the folders it is given,
 * so a test gives it folders of its own.
 *
 * Hides: the names and the usual folders per CLI and per platform. On Windows
 * `.exe` is found first, then npm's `.cmd` shim in the same folder; the
 * launcher (not this module) turns a shim into `node <script>`, so no shell
 * is ever used.
 *
 * `childPath` is what a child's PATH should be: the CLI's own folder first
 * (npm-installed CLIs are `#!/usr/bin/env node` scripts that need `node`
 * beside them or on the PATH), then the PATH it had, then the usual Node
 * folders.
 */
import { accessSync, constants, readdirSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";

export type Cli = "claude" | "codex" | "agy";

/** Folders under the home folder that are this CLI's own, then every CLI's shared ones. */
const OWN: Record<Cli, readonly (readonly string[])[]> = {
  claude: [
    [".local", "bin"],
    [".claude", "local"],
    [".npm-global", "bin"],
  ],
  codex: [
    [".local", "bin"],
    [".npm-global", "bin"],
    ["AppData", "Roaming", "npm"],
  ],
  agy: [
    [".local", "bin"],
    ["AppData", "Local", "agy", "bin"],
  ],
};
const SHARED: readonly (readonly string[])[] = [
  [".npm-global", "bin"],
  ["AppData", "Roaming", "npm"],
  [".volta", "bin"],
  [".bun", "bin"],
  [".local", "share", "pnpm"],
];
const ABSOLUTE = ["/opt/homebrew/bin", "/usr/local/bin"];

export interface Where {
  /** The PATH variable's text. */
  readonly path: string;
  readonly home: string;
  readonly platform: string;
}

/** Version names ("v22.3.0", "v9.0.0") newest first, compared as numbers, so v10 is newer than v9. */
export function newestFirst(a: string, b: string): number {
  const parts = (v: string) => (v.match(/\d+/g) ?? []).map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (y[i] ?? 0) - (x[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** The bin folders of the Node version managers that keep one folder per version (newest first). */
function managedNodeBins(home: string, p: typeof posix): string[] {
  const versions = (root: string, below: string[]) => {
    try {
      return readdirSync(root)
        .sort(newestFirst)
        .map((v) => p.join(root, v, ...below));
    } catch {
      return [];
    }
  };
  return [
    ...versions(p.join(home, ".nvm", "versions", "node"), ["bin"]),
    ...versions(p.join(home, ".local", "share", "fnm", "node-versions"), ["installation", "bin"]),
    ...versions(p.join(home, "Library", "Application Support", "fnm", "node-versions"), ["installation", "bin"]),
  ];
}

/** The folders where a CLI is usually installed, in the order they are tried. */
function usualFolders(cli: Cli, where: Where): string[] {
  const windows = where.platform === "win32";
  const p = windows ? win32 : posix;
  const own = OWN[cli].map((parts) => p.join(where.home, ...parts));
  const shared = SHARED.map((parts) => p.join(where.home, ...parts));
  return [...own, ...shared, ...(windows ? [] : [...ABSOLUTE, ...managedNodeBins(where.home, posix)])].filter(
    (folder, i, all) => all.indexOf(folder) === i,
  );
}

/** Every place `cli` would be, in the order they are tried. */
export function candidates(cli: Cli, where: Where): string[] {
  const windows = where.platform === "win32";
  const p = windows ? win32 : posix;
  const files = windows ? [`${cli}.exe`, `${cli}.cmd`] : [cli];
  const onPath = where.path.split(p.delimiter).filter((folder) => folder !== "");
  return [...onPath, ...usualFolders(cli, where)].flatMap((folder) => files.map((file) => p.join(folder, file)));
}

/** The PATH for a child that runs `program`: its own folder, the PATH it had, then where Node usually is. */
export function childPath(program: string, where: Where): string {
  const windows = where.platform === "win32";
  const p = windows ? win32 : posix;
  const node = windows
    ? []
    : [
        ...ABSOLUTE,
        p.join(where.home, ".volta", "bin"),
        p.join(where.home, ".bun", "bin"),
        ...managedNodeBins(where.home, posix),
      ];
  const all = [p.dirname(program), ...where.path.split(p.delimiter), ...node].filter(
    (folder) => folder !== "" && folder !== ".",
  );
  return all.filter((folder, i) => all.indexOf(folder) === i).join(p.delimiter);
}

const isRunnable = (file: string, windows: boolean): boolean => {
  try {
    if (!statSync(file).isFile()) return false;
    if (!windows) accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** The CLI's executable, or null if there is none. */
export function findExecutable(cli: Cli, where: Where): string | null {
  const windows = where.platform === "win32";
  return candidates(cli, where).find((file) => isRunnable(file, windows)) ?? null;
}

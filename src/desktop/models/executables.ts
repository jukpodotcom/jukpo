/**
 * Finding a provider's CLI. A desktop launch can have a shorter PATH than a
 * terminal, so the PATH is searched first, in order, and then the folders the
 * CLI's own installers use, in order; the first regular (and, off Windows,
 * executable) file wins. Pure over its arguments, so a test gives it
 * folders of its own.
 *
 * Hides: the names and the usual folders per CLI and per platform. On Windows
 * only `.exe` is looked for: npm's `.cmd` shims cannot be started without a
 * shell, and Jukpo never uses one.
 */
import { accessSync, constants, statSync } from "node:fs";
import { posix, win32 } from "node:path";

export type Cli = "claude" | "codex" | "agy";

/** Folders under the home folder, then absolute ones. */
const USUAL: Record<Cli, { home: readonly (readonly string[])[]; absolute: readonly string[] }> = {
  claude: { home: [[".local", "bin"], [".claude", "local"], [".npm-global", "bin"]], absolute: [] },
  codex: { home: [[".local", "bin"], [".npm-global", "bin"], ["AppData", "Roaming", "npm"]], absolute: ["/opt/homebrew/bin", "/usr/local/bin"] },
  agy: { home: [[".local", "bin"], ["AppData", "Local", "agy", "bin"]], absolute: [] },
};

export interface Where {
  /** The PATH variable's text. */
  readonly path: string;
  readonly home: string;
  readonly platform: string;
}

/** Every place `cli` would be, in the order they are tried. */
export function candidates(cli: Cli, where: Where): string[] {
  const windows = where.platform === "win32";
  const p = windows ? win32 : posix;
  const file = windows ? `${cli}.exe` : cli;
  const onPath = where.path.split(p.delimiter).filter((folder) => folder !== "");
  const usual = [...USUAL[cli].home.map((parts) => p.join(where.home, ...parts)), ...(windows ? [] : USUAL[cli].absolute)];
  return [...onPath, ...usual].map((folder) => p.join(folder, file));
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

/**
 * The bridge's one method table. It is the only place that knows which port
 * methods cross the process boundary and what arguments each takes, and it
 * drives all three ends: the preload builds `window.jukpo` from it, the main
 * process registers one handler per entry, and `checkArgs` validates every
 * call from the renderer. A method added to `FilesPort` is a compile error
 * here until it has a signature, so nothing can be exposed unvalidated.
 *
 * Every port is a security boundary (AGENTS.md): fixed operations with typed,
 * validated arguments; never a command, an argument list or a URL chosen by
 * the renderer. Pure (no Node, no Electron) so the sandboxed preload can import it.
 */
import type { FilesPort } from "../core/port";

type ArgType = "string";

export const FILES_METHODS = {
  readText: ["string"],
  writeText: ["string", "string"],
  list: ["string"],
  remove: ["string"],
  exists: ["string"],
} as const satisfies Record<keyof FilesPort, readonly ArgType[]>;

export type FilesMethod = keyof typeof FILES_METHODS;

export const filesMethods = Object.keys(FILES_METHODS) as FilesMethod[];

export const channelOf = (method: FilesMethod): string => `files:${method}`;

const MAX_STRING = 64 * 1024 * 1024;

/** Throws unless `args` is exactly the arguments `method` declares. */
export function checkArgs(method: FilesMethod, args: readonly unknown[]): void {
  const types = FILES_METHODS[method];
  if (args.length !== types.length) throw new TypeError(`${method}: expected ${types.length} arguments`);
  types.forEach((type, i) => {
    const v = args[i];
    if (typeof v !== type) throw new TypeError(`${method}: argument ${i + 1} must be a ${type}`);
    if (typeof v === "string" && v.length > MAX_STRING) throw new TypeError(`${method}: argument ${i + 1} is too long`);
  });
}

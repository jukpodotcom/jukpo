/**
 * The platform port: everything the core needs from the outside world, as
 * interfaces. The core imports this file and nothing platform-specific; each
 * platform (Electron's main process now, Capacitor later, a fake in tests)
 * supplies an implementation.
 *
 * Hides: where files live and how they are written. Paths here are relative to
 * the home folder, using "/" on every platform; the core never sees an
 * absolute path, so it cannot name anything outside the home folder.
 *
 * Errors are defined out of existence where the caller could not do anything
 * useful with them: a missing file reads as `null`, a missing folder lists as
 * empty, removing what is not there succeeds. Real failures (permissions, a
 * full disk, a path that escapes the home folder) reject.
 */

export interface DirEntry {
  readonly name: string;
  readonly kind: "file" | "dir";
}

export interface FilesPort {
  /** The file's text, or `null` if there is no such file. */
  readText(path: string): Promise<string | null>;
  /** Replaces the file whole or not at all (a crash never leaves half a file). Creates parent folders. */
  writeText(path: string, text: string): Promise<void>;
  /** The folder's entries sorted by name; empty if there is no such folder. */
  list(path: string): Promise<DirEntry[]>;
  /** Removes a file or folder tree. Succeeds if it is already gone. */
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}

export interface ClockPort {
  /** Milliseconds since the Unix epoch. */
  now(): number;
}

/** TODO(E2): language models (Claude Code, Codex, Antigravity, OpenAI-compatible). Not implemented. */
export type ModelsPort = Record<string, never>;

/** TODO(E3): native dialogs (pick a folder, confirm). Not implemented. */
export type DialogsPort = Record<string, never>;

/** TODO(E3): opening a link in the system browser. Not implemented. */
export type LinksPort = Record<string, never>;

/** What a platform adapter provides to the core. */
export interface Port {
  readonly files: FilesPort;
  readonly clock: ClockPort;
  // readonly models: ModelsPort;   (E2)
  // readonly dialogs: DialogsPort; (E3)
  // readonly links: LinksPort;     (E3)
}

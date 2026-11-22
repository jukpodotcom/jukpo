/**
 * The platform port: everything the core needs from the outside world, as
 * interfaces. The core imports this file and nothing platform-specific; each
 * platform (Electron's main process now, Capacitor later, a fake in tests)
 * supplies an implementation.
 *
 * Hides: where files live and how they are written. Paths here are relative to
 * the root of the files object they are given to, using "/" on every platform;
 * the core never sees an absolute path, so it cannot name anything outside a root.
 *
 * The record's side has no `remove`, no `exists` and no unconditional write, so
 * the core cannot overwrite or delete a record file by construction: a record
 * file is appended to (logs), written once (content-addressed files, the
 * record's marker), or replaced only if it is still what the writer read
 * (notes). The device folder is this device's own and keeps the plain operations.
 *
 * Errors are defined out of existence where the caller could not do anything
 * useful with them: a missing file reads as `null`, a missing folder lists as
 * empty. Real failures (permissions, a full disk, a path that escapes the
 * root) reject.
 */

/** What the file system says about one path. */
export interface Stat {
  readonly kind: "file" | "dir";
  /** Bytes; 0 for a folder (a folder's size means nothing here). */
  readonly size: number;
  /** Last modified, whole milliseconds since the Unix epoch. */
  readonly modified: number;
}

export interface DirEntry extends Stat {
  readonly name: string;
}

/**
 * A file as an editor read it: its `Stat` and the hash of its text (the first
 * 128 bits of the SHA-256 of its UTF-8, as 32 lowercase hex characters). Size
 * and modified time alone are not enough: a coarse file system (FAT keeps two
 * seconds) or a sync tool that preserves times can change a file's content
 * without changing either.
 */
export type FileVersion = Stat & { readonly hash: string };

/** What a conditional write requires of the file: not there at all, or exactly as this version says. */
export type Expect = "absent" | FileVersion;

export interface RecordFiles {
  /** The file's text, or `null` if there is no such file. */
  readText(path: string): Promise<string | null>;
  /** The folder's entries sorted by name; empty if there is no such folder. */
  list(path: string): Promise<DirEntry[]>;
  /** The path's kind, size and modified time, or `null` if there is nothing there. */
  stat(path: string): Promise<Stat | null>;
  /**
   * Adds `text` to the end of the file, creating it and its folders. If the
   * file does not end in a newline (a torn last line), starts a new line
   * first, so appended text never joins a torn one. Flushed before it
   * resolves. For logs.
   */
  appendText(path: string, text: string): Promise<void>;
  /**
   * Writes the file whole (a crash never leaves half a file), but only if it
   * is as `expect` says; returns false, writing nothing, if it was not.
   * "absent": content-addressed files, a new note, the record's marker.
   * A `FileVersion`: a note the editor read. The adapter checks just before the
   * file is put in place, so a sync that arrived since the read is not
   * overwritten (no file system offers a true compare-and-swap; the window is
   * milliseconds against a sync tool's seconds).
   */
  writeText(path: string, text: string, expect: Expect): Promise<boolean>;
}

export interface DeviceFiles extends Omit<RecordFiles, "writeText"> {
  /** Replaces the file whole or not at all. Creates parent folders. */
  writeText(path: string, text: string): Promise<void>;
  /** Removes a file or folder tree. Succeeds if it is already gone. */
  remove(path: string): Promise<void>;
}

export interface ClockPort {
  /** Milliseconds since the Unix epoch. */
  now(): number;
  /** The device's offset from UTC at `at`, in minutes, east positive (UTC-4 is -240). */
  utcOffset(at: number): number;
}

export interface RandomPort {
  /** `count` random bytes, from a cryptographic source on a device and a seeded one in tests. */
  bytes(count: number): Uint8Array;
}

/** TODO(E2): language models (Claude Code, Codex, Antigravity, OpenAI-compatible). Not implemented. */
export type ModelsPort = Record<string, never>;

/** TODO(E3): native dialogs (pick a folder, confirm). Not implemented. */
export type DialogsPort = Record<string, never>;

/** TODO(E3): opening a link in the system browser. Not implemented. */
export type LinksPort = Record<string, never>;

/** What a platform adapter provides to the core. */
export interface Port {
  /**
   * The learning record's folder: the part a person may sync. May be far from
   * the device folder, and the core never sees either path.
   */
  readonly record: RecordFiles;
  /** This device's own folder (its id, drafts, cache): never synced, never inside `record`. */
  readonly device: DeviceFiles;
  readonly clock: ClockPort;
  readonly random: RandomPort;
  /**
   * A hash of the operating system's machine id, the same on every call on
   * one computer and different on another: how the core notices that a
   * device folder was copied to a second machine.
   */
  machine(): Promise<string>;
  // readonly models: ModelsPort;   (E2)
  // readonly dialogs: DialogsPort; (E3)
  // readonly links: LinksPort;     (E3)
}

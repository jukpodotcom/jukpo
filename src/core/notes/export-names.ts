/**
 * The rules for the name of a file or folder the notes make for the learner, and how a title becomes one (`safeName`),
 * in one place so the core (which makes names) and the bridge (which refuses bad ones) cannot disagree. A name has no
 * character a file system or Obsidian's links read specially, is NFC, fits in bytes, and is never a Windows device
 * name. `exportProblem` asks the same of a whole export.
 */
import { isObject } from "../record/schema";

/** A name's limit in UTF-8 bytes: under the 255 a file system takes, with room for a number added to a taken name. */
const MAX_NAME = 200;
const MAX_EXPORT_FILES = 10_000;
const MAX_EXPORT_BYTES = 64 * 1024 * 1024;

const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9\u00b9\u00b2\u00b3])$/i;

/** The part of a name before its first dot, without the spaces Windows ignores at its end. */
const stemOf = (name: string): string => (name.split(".")[0] ?? "").replace(/ +$/, "");

/**
 * Whether `name` is, or starts (before its first dot) with, a name Windows reserves for a device ("con", "nul.txt").
 */
export const isReserved = (name: string): boolean => RESERVED.test(stemOf(name));

/** `name` with a reserved stem made safe by an underscore on the stem ("Con. law" becomes "Con_. law"). */
export function unreserved(name: string): string {
  if (!isReserved(name)) return name;
  const stem = stemOf(name);
  return `${stem}_${name.slice(stem.length)}`;
}

export function utf8Length(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** `text` cut to at most `max` bytes, whole characters. */
export function cutBytes(text: string, max: number): string {
  let out = "";
  let bytes = 0;
  for (const ch of text) {
    const n = utf8Length(ch);
    if (bytes + n > max) break;
    out += ch;
    bytes += n;
  }
  return out;
}

// eslint-disable-next-line no-control-regex -- control characters are exactly what a file name may not hold
const FORBIDDEN = /[\\/:*?"<>|#^[\]\u0000-\u001f]/g;
/** A file name's stem is cut to this many bytes: room for ".md" and a number under `MAX_NAME`. */
const FILE_BYTES = 185;

/** A title as a file's name (without ".md"): NFC, never empty, never a path, never reserved, at most `max` bytes. */
export function safeName(title: string, max = FILE_BYTES): string {
  let name = title
    .normalize("NFC")
    .replace(FORBIDDEN, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[. ]+|[. ]+$/g, "");
  name = cutBytes(name, max)
    .trim()
    .replace(/[. ]+$/g, "");
  if (name === "") name = "Untitled";
  return unreserved(name);
}

/** The key two names collide on in a folder on a case-insensitive system: NFC, lower case. */
export const collisionKey = (name: string): string => name.normalize("NFC").toLowerCase();

/**
 * What a file or folder name of an export may be: one level, safe on every file system, NFC, within `MAX_NAME` bytes.
 */
export const isExportName = (x: unknown): x is string =>
  typeof x === "string" &&
  x.length >= 1 &&
  utf8Length(x) <= MAX_NAME &&
  x === x.normalize("NFC") &&
  // eslint-disable-next-line no-control-regex -- control characters are exactly what a file name may not hold
  !/[\\/:*?"<>|\u0000-\u001f]/.test(x) &&
  !/^\.+$/.test(x) &&
  !/^[. ]|[. ]$/.test(x) &&
  !isReserved(x);

/** A safe name ending in ".md", flat or in one folder of the export ("Stoicism/space.md"); never deeper. */
const isExportFile = (name: string): boolean =>
  name.endsWith(".md") && name.split("/").length <= 2 && name.split("/").every(isExportName);

/**
 * What is wrong with an export as it reaches the platform, or null: bad folder name, too many files or too much text,
 * names that collide on a Mac or Windows folder, or a folder that is also a file's name. Each problem says what the
 * export must be, as every refusal at the bridge does.
 */
export function exportProblem(folder: unknown, files: unknown): string | null {
  if (!isExportName(folder)) return "must be a folder name: one level, no separators";
  if (!Array.isArray(files)) return "Markdown files must be a list";
  if (files.length > MAX_EXPORT_FILES) return `Markdown files must be at most ${MAX_EXPORT_FILES}`;
  const seen = new Set<string>();
  const folders = new Set<string>();
  let chars = 0;
  const listed: readonly unknown[] = files;
  for (const f of listed) {
    if (
      !isObject(f) ||
      !Object.keys(f).every((k) => k === "name" || k === "text") ||
      typeof f["name"] !== "string" ||
      typeof f["text"] !== "string"
    )
      return "Markdown files must be a name and its text each, and nothing else";
    const name = f["name"];
    if (!isExportFile(name)) return "Markdown files must be named as Markdown files";
    if (seen.has(collisionKey(name))) return "Markdown files must be named differently on a Mac or Windows folder";
    seen.add(collisionKey(name));
    if (name.includes("/")) folders.add(collisionKey(name.split("/")[0] ?? name));
    chars += f["text"].length;
  }
  if (chars > MAX_EXPORT_BYTES) return `Markdown files must be at most ${MAX_EXPORT_BYTES} characters of text`;
  return [...folders].some((f) => seen.has(f)) ? "Markdown files must be in folders that no file is named as" : null;
}

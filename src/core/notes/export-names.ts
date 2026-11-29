/**
 * The rules for the name of a file or folder the notes make for the learner
 * (an export, a rescued note), and how a title becomes one (`safeName`), in
 * one place so that the core (which makes the names) and the bridge (which
 * refuses any that break them) cannot disagree: no character a file system or
 * Obsidian's links read specially, at most so many UTF-8 bytes (file systems
 * count bytes, 255 at the most), in Unicode's NFC form (so "café" typed two
 * ways is one name), and never one of Windows' reserved device names, with or
 * without an extension.
 */

const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9\u00b9\u00b2\u00b3])$/i;

/** The part of a name before its first dot, without the spaces Windows ignores at its end: what decides whether it is a device's name. */
const stemOf = (name: string): string => (name.split(".")[0] ?? "").replace(/ +$/, "");

/** Whether `name` is, or starts (before its first dot) with, a name Windows reserves for a device ("con", "Con. law", "nul.txt", "con .md"). */
export const isReserved = (name: string): boolean => RESERVED.test(stemOf(name));

/** `name` with a reserved stem made safe by an underscore on the stem itself ("Con. law" becomes "Con_. law"), so that `isReserved` is false for what comes back. */
export function unreserved(name: string): string {
  if (!isReserved(name)) return name;
  const stem = stemOf(name);
  return `${stem}_${name.slice(stem.length)}`;
}

export function utf8Length(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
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
/** A file name's stem is cut to this many bytes: room for ".md" and a number under the 200 the bridge allows. */
const FILE_BYTES = 185;

/** A title as a file's name (without ".md"): NFC, never empty ("Untitled"), never a path, never reserved, at most `max` bytes. */
export function safeName(title: string, max = FILE_BYTES): string {
  let name = title.normalize("NFC").replace(FORBIDDEN, "-").replace(/\s+/g, " ").trim().replace(/^[. ]+|[. ]+$/g, "");
  name = cutBytes(name, max).trim().replace(/[. ]+$/g, "");
  if (name === "") name = "Untitled";
  return unreserved(name);
}

/** The key two names collide on in a folder on a case-insensitive system: NFC, lower case. */
export const collisionKey = (name: string): string => name.normalize("NFC").toLowerCase();

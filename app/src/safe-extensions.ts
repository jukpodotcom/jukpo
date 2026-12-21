// Decides which Attachment files the App may hand to the operating system, which MIME types may render inline, and
// which files a Note plays or pages through in place. Hides every allowlist, so no shell or editor judges a file alone.

/** Documents and media that the operating system opens in a viewer rather than runs; SVG is left out on purpose. */
const safeOpenExtensions = new Set([
  ...["png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "heic", "heif", "avif"],
  "pdf",
  ...["txt", "md", "markdown", "csv", "tsv", "json", "rtf"],
  ...["doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp"],
  ...["mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "flac"],
  ...["mp4", "m4v", "mov", "webm", "ogv", "mkv", "avi"],
]);

/** Passive types a page may render from Attachment bytes; anything else could run script, so it downloads instead. */
const inlineMimes = new Set([
  ...["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/avif", "image/heic", "image/heif"],
  "application/pdf",
  ...["text/plain", "text/csv", "text/markdown"],
]);

/** What a file Block can show in place of a plain card: a player for sound or video, or a page of a PDF. */
export type InlineMediaKind = "audio" | "video" | "pdf";

const inlineMediaExtensions: ReadonlyMap<string, InlineMediaKind> = new Map([
  ...["mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "flac"].map((ext): [string, InlineMediaKind] => [ext, "audio"]),
  ...["mp4", "m4v", "webm", "ogv", "mov"].map((ext): [string, InlineMediaKind] => [ext, "video"]),
  ["pdf", "pdf"],
]);

/** Device names Windows will not open as files, with or without an extension; `¹²³` are digits to Windows too. */
const windowsReservedName = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(\s*\..*)?$/i;
/** Well under the 255-byte name limit of common file systems, leaving room for a copy suffix such as ` (2)`. */
const maxNameBytes = 200;
const maxExtensionLength = 16;
const encoder = new TextEncoder();

const trimEdges = (name: string): string => name.replace(/^[\s.]+|[\s.]+$/g, "");
const byteLength = (text: string): number => encoder.encode(text).length;

/** True only when `filename`'s final extension, after sanitizing, is on the safe document and media allowlist. */
export function isSafeOpenExtension(filename: string): boolean {
  const name = sanitizeAttachmentFilename(filename);
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return false;
  return safeOpenExtensions.has(name.slice(dot + 1).toLowerCase());
}

/**
 * Turns an Attachment's stored name into one safe to write in any directory on Windows, macOS, Linux, iOS, or Android:
 * at most 200 UTF-8 bytes, with no path separators, control or bidirectional characters, reserved device names,
 * or leading or trailing dots and spaces. Sanitizing a sanitized name changes nothing.
 */
export function sanitizeAttachmentFilename(filename: string): string {
  const cleaned = trimEdges(
    filename
      .normalize("NFC")
      .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "")
      .replace(/[<>:"/\\|?*]/g, "_")
      .replace(/\s+/g, " "),
  );
  const named = windowsReservedName.test(cleaned) ? `_${cleaned}` : cleaned;
  // Cutting can leave a trailing dot or space, so the edges are trimmed again after it.
  const shortened = trimEdges(shorten(named));
  return shortened.length === 0 ? "attachment" : shortened;
}

/** A `<name>.md` file name for `title` that is safe on every platform; a blank title names `Untitled.md`. */
export function safeMarkdownFilename(title: string): string {
  const stem = title
    .trim()
    .replace(/(\.md)+$/i, "")
    .replace(/[\s.]+$/, "");
  const name = sanitizeAttachmentFilename(`${stem}.md`);
  return name.length > 3 && name.toLowerCase().endsWith(".md") ? name : "Untitled.md";
}

/** Returns the MIME type to serve Attachment bytes under: passive types pass, anything else becomes a download. */
export function safeInlineMime(mime: string): string {
  const essence = (mime.split(";", 1)[0] ?? "").trim().toLowerCase();
  if (inlineMimes.has(essence)) return essence;
  if (/^(audio|video)\/[a-z0-9.+-]+$/.test(essence)) return essence;
  return "application/octet-stream";
}

/**
 * What `filename`, or else its served `mime`, says a file Block shows in place; null for a plain file card. A MIME type
 * counts only once it passes `safeInlineMime`.
 */
export function inlineMediaKind(filename: string, mime: string): InlineMediaKind | null {
  const name = sanitizeAttachmentFilename(filename);
  const dot = name.lastIndexOf(".");
  const byName = dot > 0 ? inlineMediaExtensions.get(name.slice(dot + 1).toLowerCase()) : undefined;
  if (byName !== undefined) return byName;
  const served = safeInlineMime(mime);
  if (served === "application/pdf") return "pdf";
  if (served.startsWith("audio/")) return "audio";
  return served.startsWith("video/") ? "video" : null;
}

/** Cuts the base name to fit `maxNameBytes`, keeping a short extension and never splitting a code point. */
function shorten(name: string): string {
  if (byteLength(name) <= maxNameBytes) return name;
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 && [...name.slice(dot)].length <= maxExtensionLength ? name.slice(dot) : "";
  const base = extension === "" ? name : name.slice(0, dot);
  let budget = maxNameBytes - byteLength(extension);
  let end = 0;
  for (const char of base) {
    budget -= byteLength(char);
    if (budget < 0) break;
    end += char.length;
  }
  return `${base.slice(0, end)}${extension}`;
}

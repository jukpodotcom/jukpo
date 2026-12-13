// Decides which Attachment files the App may hand to the operating system and which MIME types may render inline.
// Hides both allowlists, so Desktop and Mobile shells never judge a file name or MIME type on their own.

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

const windowsReservedName = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const maxNameLength = 120;

/** True only when `filename`'s final extension, after sanitizing, is on the safe document and media allowlist. */
export function isSafeOpenExtension(filename: string): boolean {
  const name = sanitizeAttachmentFilename(filename);
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return false;
  return safeOpenExtensions.has(name.slice(dot + 1).toLowerCase());
}

/**
 * Turns an Attachment's stored name into one safe to write in any directory on Windows, macOS, Linux, iOS, or Android:
 * no path separators, control or bidirectional characters, reserved device names, leading dots, or trailing dots.
 */
export function sanitizeAttachmentFilename(filename: string): string {
  const cleaned = filename
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/[<>:"/\\|?*]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  const named = windowsReservedName.test(cleaned) ? `_${cleaned}` : cleaned;
  const shortened = shorten(named);
  return shortened.length === 0 ? "attachment" : shortened;
}

/** Returns the MIME type to serve Attachment bytes under: passive types pass, anything else becomes a download. */
export function safeInlineMime(mime: string): string {
  const essence = (mime.split(";", 1)[0] ?? "").trim().toLowerCase();
  if (inlineMimes.has(essence)) return essence;
  if (/^(audio|video)\/[a-z0-9.+-]+$/.test(essence)) return essence;
  return "application/octet-stream";
}

/** Keeps the extension while cutting the base name, counting code points so no surrogate pair is split. */
function shorten(name: string): string {
  const chars = [...name];
  if (chars.length <= maxNameLength) return name;
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? [...name.slice(dot)] : [];
  if (extension.length >= maxNameLength / 2) return chars.slice(0, maxNameLength).join("");
  const base = [...(dot > 0 ? name.slice(0, dot) : name)];
  return [...base.slice(0, maxNameLength - extension.length), ...extension].join("").replace(/[\s.]+$/, "");
}

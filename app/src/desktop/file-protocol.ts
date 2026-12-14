// Serves `jukpo-file://` URLs to the main window: decrypted Attachment bytes and cached PDF thumbnails, nothing else.
// Hides URL parsing, inline-safe headers, and byte ranges for media seeking; access checks live in the sources.
import { isUuid } from "@jukpo/core";
import type { Protocol } from "electron";
import { safeInlineMime } from "../safe-extensions";

export const FILE_SCHEME = "jukpo-file";

/** Privileges for `protocol.registerSchemesAsPrivileged`, which must run before the app is ready. */
export const fileSchemePrivileges = { standard: true, secure: true, supportFetchAPI: true, stream: true };

export const attachmentUrl = (spaceId: string, attachmentId: string): string =>
  `${FILE_SCHEME}://attachment/${spaceId}/${attachmentId}`;

export const pdfThumbnailUrl = (spaceId: string, attachmentId: string): string =>
  `${FILE_SCHEME}://pdf-thumb/${spaceId}/${attachmentId}`;

/** Each source resolves undefined, or throws, when the file is missing or no signed-in Account can read its Space. */
export type FileSources = {
  attachment(spaceId: string, attachmentId: string): Promise<{ mime: string; data: Uint8Array } | undefined>;
  pdfThumbnail(spaceId: string, attachmentId: string): Promise<Uint8Array | undefined>;
};

export function registerFileProtocol(protocol: Pick<Protocol, "handle">, sources: FileSources): void {
  protocol.handle(FILE_SCHEME, (request) => respondToFileRequest(request, sources));
}

export async function respondToFileRequest(request: Request, sources: FileSources): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
  const url = new URL(request.url);
  const [empty, spaceId, attachmentId, ...rest] = url.pathname.split("/");
  const isWellFormed =
    url.protocol === `${FILE_SCHEME}:` && empty === "" && rest.length === 0 && url.search === "" && url.hash === "";
  if (!isWellFormed || !isUuid(spaceId) || !isUuid(attachmentId)) return notFound();

  if (url.host === "attachment") {
    const attachment = await sources.attachment(spaceId, attachmentId).catch(() => undefined);
    return attachment ? bytesResponse(request, attachment.data, safeInlineMime(attachment.mime)) : notFound();
  }
  if (url.host === "pdf-thumb") {
    const png = await sources.pdfThumbnail(spaceId, attachmentId).catch(() => undefined);
    return png ? bytesResponse(request, png, "image/png") : notFound();
  }
  return notFound();
}

function bytesResponse(request: Request, data: Uint8Array, mime: string): Response {
  const headers = new Headers({
    "Content-Type": mime,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
    "Cache-Control": "no-store",
    "Accept-Ranges": "bytes",
  });
  const range = parseRange(request.headers.get("range"), data.length);
  if (range === "unsatisfiable") {
    headers.set("Content-Range", `bytes */${data.length}`);
    return new Response(null, { status: 416, headers });
  }
  const [start, end] = range ?? [0, data.length];
  if (range) headers.set("Content-Range", `bytes ${start}-${end - 1}/${data.length}`);
  headers.set("Content-Length", String(end - start));
  const body = request.method === "HEAD" ? null : data.slice(start, end);
  return new Response(body, { status: range ? 206 : 200, headers });
}

/**
 * Reads one `bytes=` range as a half-open `[start, end)` span. Returns undefined to serve the whole file, as RFC 9110
 * allows for a missing, malformed, or multi-part range.
 */
function parseRange(header: string | null, size: number): [number, number] | "unsatisfiable" | undefined {
  const match = header === null ? null : /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return undefined;
  const [, first = "", last = ""] = match;
  if (first === "" && last === "") return undefined;
  if (first === "") {
    const suffix = Number(last);
    if (suffix === 0 || size === 0) return "unsatisfiable";
    return [Math.max(0, size - suffix), size];
  }
  const start = Number(first);
  if (last !== "" && Number(last) < start) return undefined;
  if (start >= size) return "unsatisfiable";
  const end = last === "" ? size : Math.min(Number(last) + 1, size);
  return [start, end];
}

const notFound = (): Response => new Response(null, { status: 404 });

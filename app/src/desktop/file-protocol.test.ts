import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { attachmentUrl, pdfThumbnailUrl, respondToFileRequest, type FileSources } from "./file-protocol";

const space = randomUUID();
const id = randomUUID();
const bytes = Uint8Array.from({ length: 100 }, (_, index) => index);

function sources(mime = "image/png"): FileSources {
  return {
    attachment: async (spaceId, attachmentId) =>
      spaceId === space && attachmentId === id ? { mime, data: bytes } : undefined,
    pdfThumbnail: async (spaceId, attachmentId) =>
      spaceId === space && attachmentId === id ? Uint8Array.of(137, 80, 78, 71) : undefined,
  };
}

const get = (url: string, headers: Record<string, string> = {}, method = "GET") =>
  new Request(url, { method, headers });

describe("jukpo-file:// responses", () => {
  it("serves Attachment bytes with headers that keep them passive", async () => {
    const res = await respondToFileRequest(get(attachmentUrl(space, id)), sources());
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      "content-type": "image/png",
      "content-length": "100",
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox",
      "cache-control": "no-store",
      "accept-ranges": "bytes",
    });
  });

  it.each(["text/html", "image/svg+xml", "application/xhtml+xml", "text/javascript"])(
    "serves %s as a download",
    async (mime) => {
      const res = await respondToFileRequest(get(attachmentUrl(space, id)), sources(mime));
      expect(res.headers.get("content-type")).toBe("application/octet-stream");
    },
  );

  it.each([
    ["bytes=10-19", 10, 20],
    ["bytes=90-", 90, 100],
    ["bytes=95-500", 95, 100],
    ["bytes=-5", 95, 100],
    ["bytes=-500", 0, 100],
  ])("answers %s with a partial response", async (range, start, end) => {
    const res = await respondToFileRequest(get(attachmentUrl(space, id), { range }), sources());
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes ${start}-${end - 1}/100`);
    expect(res.headers.get("content-length")).toBe(String(end - start));
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes.slice(start, end));
  });

  it.each(["bytes=100-", "bytes=500-600", "bytes=-0"])("refuses unsatisfiable %s", async (range) => {
    const res = await respondToFileRequest(get(attachmentUrl(space, id), { range }), sources());
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe("bytes */100");
  });

  it.each(["bytes=5-1", "bytes=0-1,4-5", "items=0-1", "bytes=-"])("ignores malformed %s", async (range) => {
    const res = await respondToFileRequest(get(attachmentUrl(space, id), { range }), sources());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe("100");
  });

  it("answers HEAD without a body", async () => {
    const res = await respondToFileRequest(get(attachmentUrl(space, id), {}, "HEAD"), sources());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe("100");
    expect(res.body).toBeNull();
  });

  it("serves cached PDF thumbnails as PNG", async () => {
    const res = await respondToFileRequest(get(pdfThumbnailUrl(space, id)), sources());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-security-policy")).toBe("sandbox");
  });

  it.each([
    `jukpo-file://attachment/${space}/${randomUUID()}`,
    `jukpo-file://pdf-thumb/${randomUUID()}/${id}`,
    `jukpo-file://other/${space}/${id}`,
    `jukpo-file://attachment/${space}`,
    `jukpo-file://attachment/${space}/${id}/extra`,
    `jukpo-file://attachment/${space}/${id}?x=1`,
    `jukpo-file://attachment/not-a-uuid/${id}`,
  ])("answers 404 for %s", async (url) => {
    expect((await respondToFileRequest(get(url), sources())).status).toBe(404);
  });

  it("answers 404 when the source refuses, and 405 for writes", async () => {
    const refusing: FileSources = {
      attachment: async () => {
        throw new Error("This account does not have access to that space.");
      },
      pdfThumbnail: async () => {
        throw new Error("no");
      },
    };
    expect((await respondToFileRequest(get(attachmentUrl(space, id)), refusing)).status).toBe(404);
    expect((await respondToFileRequest(get(pdfThumbnailUrl(space, id)), refusing)).status).toBe(404);
    expect((await respondToFileRequest(get(attachmentUrl(space, id), {}, "POST"), sources())).status).toBe(405);
  });
});

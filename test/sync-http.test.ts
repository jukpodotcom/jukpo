import { encodeBase64 } from "@jukpo/core";
import { ATTACHMENT_HEADERS, ATTACHMENT_MAX_BYTES } from "@jukpo/core/attachment";
import { describe, expect, it } from "vitest";
import { createSyncHttp } from "../app/src/client/sync/http";

const origin = "https://notes.example";
const chunkBytes = 1024 * 1024;

const recordHeaders = (): Record<string, string> => ({
  [ATTACHMENT_HEADERS.recordId]: crypto.randomUUID(),
  [ATTACHMENT_HEADERS.author]: crypto.randomUUID(),
  [ATTACHMENT_HEADERS.key]: "1",
  [ATTACHMENT_HEADERS.read]: "0",
  [ATTACHMENT_HEADERS.number]: "1",
  [ATTACHMENT_HEADERS.at]: "5",
  [ATTACHMENT_HEADERS.signature]: encodeBase64(new Uint8Array(64)),
});

/** A body of `total` bytes sent in 1 MB chunks, counting how many chunks were pulled and whether it was cancelled. */
function streamedBody(total: number) {
  const seen = { pulled: 0, cancelled: false };
  let left = total;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      seen.pulled++;
      const size = Math.min(chunkBytes, left);
      left -= size;
      controller.enqueue(new Uint8Array(size));
      if (left === 0) controller.close();
    },
    cancel() {
      seen.cancelled = true;
    },
  });
  return { body, seen };
}

describe("attachment downloads", () => {
  const download = (res: Response) =>
    createSyncHttp(async () => res).getAttachment(origin, "t", crypto.randomUUID(), crypto.randomUUID());

  it("accepts a body of up to the largest sealed Attachment", async () => {
    const { body } = streamedBody(ATTACHMENT_MAX_BYTES);
    const result = await download(new Response(body, { headers: recordHeaders() }));
    expect(result.ok && result.data.sealed.length).toBe(ATTACHMENT_MAX_BYTES);
  });

  it("stops reading a body once it grows past the largest sealed Attachment", async () => {
    const { body, seen } = streamedBody(ATTACHMENT_MAX_BYTES + 3 * chunkBytes);
    expect(await download(new Response(body, { headers: recordHeaders() }))).toEqual({ ok: false, status: 200 });
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(ATTACHMENT_MAX_BYTES / chunkBytes + 3);
  });

  it("reads nothing when the declared length is over the limit", async () => {
    const { body, seen } = streamedBody(chunkBytes);
    const headers = { ...recordHeaders(), "content-length": String(ATTACHMENT_MAX_BYTES + 1) };
    expect(await download(new Response(body, { headers }))).toEqual({ ok: false, status: 200 });
    expect(seen.cancelled).toBe(true);
  });
});

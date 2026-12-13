// Disk volume holding sealed Attachment bytes at `<root>/<space>/<attachment>`, staging uploads under `<root>/.tmp`.
// Postgres decides which blobs exist: a blob without an `attachments` row is an orphan to sweep.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { isUuid } from "@jukpo/core";

/** An upload fully written to a private temporary file and not yet visible to downloads. */
export type StagedAttachment = {
  kind: "staged";
  size: number;
  contentHash: Uint8Array;
  readAll: () => Promise<Uint8Array>;
  /** Moves the bytes to their final path, replacing any orphan there; call only while holding the Space row lock. */
  commit: (space: string, attachment: string) => Promise<void>;
  /** Deletes the temporary file; a no-op after `commit`. */
  discard: () => Promise<void>;
};

export type StagedUpload = StagedAttachment | { kind: "too-large" } | { kind: "empty" };

export type AttachmentBlobStore = {
  /** Writes `body` to a temporary file, stopping and deleting it as soon as it exceeds `maxBytes`. */
  stageUpload: (body: ReadableStream<Uint8Array>, maxBytes: number) => Promise<StagedUpload>;
  openStream: (
    space: string,
    attachment: string,
  ) => Promise<{ stream: ReadableStream<Uint8Array>; size: number } | undefined>;
  remove: (space: string, attachment: string) => Promise<void>;
  /** Deletes temporary files last written more than `olderThanMs` before `now`, so in-flight uploads survive. */
  sweepTemp: (olderThanMs: number, now: Date) => Promise<number>;
  /** Lists blobs last written more than `olderThanMs` before `now`, for the caller to check against Postgres. */
  staleBlobs: (olderThanMs: number, now: Date) => Promise<{ space: string; attachment: string }[]>;
};

const tmpName = ".tmp";

class TooLarge extends Error {}

export function createDiskAttachmentStore(root: string): AttachmentBlobStore {
  const tmpDir = join(root, tmpName);
  const blobPath = (space: string, attachment: string) => join(root, space, attachment);

  return {
    async stageUpload(body, maxBytes) {
      await mkdir(tmpDir, { recursive: true });
      const tempPath = join(tmpDir, randomUUID());
      const hash = createHash("sha256");
      let size = 0;
      try {
        await pipeline(
          body,
          async function* (source: AsyncIterable<Uint8Array>) {
            for await (const chunk of source) {
              size += chunk.length;
              if (size > maxBytes) throw new TooLarge();
              hash.update(chunk);
              yield chunk;
            }
          },
          createWriteStream(tempPath, { flags: "wx" }),
        );
      } catch (error) {
        await rm(tempPath, { force: true });
        if (error instanceof TooLarge) return { kind: "too-large" };
        throw error;
      }
      if (size === 0) {
        await rm(tempPath, { force: true });
        return { kind: "empty" };
      }
      return {
        kind: "staged",
        size,
        contentHash: hash.digest(),
        readAll: () => readFile(tempPath),
        async commit(space, attachment) {
          await mkdir(join(root, space), { recursive: true });
          await rename(tempPath, blobPath(space, attachment));
        },
        discard: () => rm(tempPath, { force: true }),
      };
    },

    async openStream(space, attachment) {
      const path = blobPath(space, attachment);
      const info = await stat(path).catch((error: unknown) => {
        if (isMissing(error)) return undefined;
        throw error;
      });
      return info === undefined ? undefined : { stream: lazyFileStream(path), size: info.size };
    },

    remove: (space, attachment) => rm(blobPath(space, attachment), { force: true }),

    async sweepTemp(olderThanMs, now) {
      let removed = 0;
      for (const name of await listDir(tmpDir)) {
        const path = join(tmpDir, name);
        if (!(await isStale(path, olderThanMs, now))) continue;
        await rm(path, { force: true });
        removed++;
      }
      return removed;
    },

    async staleBlobs(olderThanMs, now) {
      const stale: { space: string; attachment: string }[] = [];
      for (const space of await listDir(root)) {
        if (!isUuid(space)) continue;
        for (const attachment of await listDir(join(root, space))) {
          if (isUuid(attachment) && (await isStale(blobPath(space, attachment), olderThanMs, now))) {
            stale.push({ space, attachment });
          }
        }
      }
      return stale;
    },
  };
}

/** Opens `path` only once the response is read, so a body that is never consumed holds no file descriptor. */
function lazyFileStream(path: string): ReadableStream<Uint8Array> {
  let chunks: AsyncIterator<Uint8Array> | undefined;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        chunks ??= createReadStream(path)[Symbol.asyncIterator]();
        const next = await chunks.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      },
      async cancel() {
        await chunks?.return?.();
      },
    },
    { highWaterMark: 0 },
  );
}

async function isStale(path: string, olderThanMs: number, now: Date): Promise<boolean> {
  const info = await stat(path).catch((error: unknown) => {
    if (isMissing(error)) return undefined;
    throw error;
  });
  return info !== undefined && info.isFile() && info.mtimeMs < now.getTime() - olderThanMs;
}

async function listDir(path: string): Promise<string[]> {
  return readdir(path).catch((error: unknown) => {
    if (isMissing(error) || isNotDirectory(error)) return [];
    throw error;
  });
}

const isMissing = (error: unknown) => error instanceof Error && Reflect.get(error, "code") === "ENOENT";
const isNotDirectory = (error: unknown) => error instanceof Error && Reflect.get(error, "code") === "ENOTDIR";

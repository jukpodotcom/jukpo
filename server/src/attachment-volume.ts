// Disk volume holding sealed Attachment bytes at `<root>/<space>/<attachment>`, staging uploads under `<root>/.tmp`.
// Postgres decides which files exist; one Server process owns a volume because in-flight uploads are tracked in memory.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { isUuid } from "@jukpo/core";
import type { SpaceLock } from "./spaces";

/** An upload fully written and fsynced to a private temporary file, not yet visible to downloads. */
export type StagedAttachment = {
  size: number;
  contentHash: Uint8Array;
  readAll: () => Promise<Uint8Array>;
  /** Durably moves the bytes to their final path in the locked Space, replacing any orphan there. */
  commit: (lock: SpaceLock, attachment: string) => Promise<void>;
};

/** `timed-out` means the body sent no bytes for the volume's idle timeout. */
export type StagedUpload<T> =
  { kind: "used"; value: T } | { kind: "too-large" } | { kind: "empty" } | { kind: "timed-out" };

export type AttachmentVolume = {
  /** Writes `body` to a temporary file, runs `use`, and removes any uncommitted temporary file before returning. */
  stageUpload: <T>(
    body: ReadableStream<Uint8Array>,
    maxBytes: number,
    use: (staged: StagedAttachment) => Promise<T>,
  ) => Promise<StagedUpload<T>>;
  openStream: (
    space: string,
    attachment: string,
  ) => Promise<{ stream: ReadableStream<Uint8Array>; size: number } | undefined>;
  remove: (lock: SpaceLock, attachment: string) => Promise<void>;
  /** Deletes temporary files of finished uploads last written more than `olderThanMs` before `now`. */
  sweepTemp: (olderThanMs: number, now: Date) => Promise<number>;
  /** Lists files last written more than `olderThanMs` before `now`, for the caller to check against Postgres. */
  staleFiles: (olderThanMs: number, now: Date) => Promise<{ space: string; attachment: string }[]>;
};

const tmpName = ".tmp";
const defaultIdleTimeoutMs = 60_000;

class TooLarge extends Error {}
class Stalled extends Error {}

export function createDiskAttachmentVolume(root: string, idleTimeoutMs = defaultIdleTimeoutMs): AttachmentVolume {
  const tmpDir = join(root, tmpName);
  const filePath = (space: string, attachment: string) => join(root, space, attachment);
  // Temporary files of uploads still staging or awaiting commit, which `sweepTemp` must never delete.
  const inFlight = new Set<string>();

  return {
    async stageUpload(body, maxBytes, use) {
      const createdDir = await mkdir(tmpDir, { recursive: true });
      if (createdDir !== undefined) await syncDirectory(dirname(createdDir));
      const name = randomUUID();
      const tempPath = join(tmpDir, name);
      inFlight.add(name);
      const release = async () => {
        await rm(tempPath, { force: true });
        inFlight.delete(name);
      };

      const hash = createHash("sha256");
      let size = 0;
      const reader = body.getReader();
      let stalled = false;
      // Cancelling the reader is the only way to wake a read the client never answers.
      const timer = setTimeout(() => {
        stalled = true;
        reader.cancel().catch(() => {});
      }, idleTimeoutMs);
      try {
        await pipeline(
          async function* () {
            for (;;) {
              const next = await reader.read();
              if (stalled) throw new Stalled();
              if (next.done) return;
              timer.refresh();
              size += next.value.length;
              if (size > maxBytes) throw new TooLarge();
              hash.update(next.value);
              yield next.value;
            }
          },
          createWriteStream(tempPath, { flags: "wx", flush: true }),
        );
      } catch (error) {
        await reader.cancel().catch(() => {});
        await release();
        if (error instanceof TooLarge) return { kind: "too-large" };
        if (error instanceof Stalled) return { kind: "timed-out" };
        throw error;
      } finally {
        clearTimeout(timer);
      }
      if (size === 0) {
        await release();
        return { kind: "empty" };
      }
      try {
        const value = await use({
          size,
          contentHash: hash.digest(),
          readAll: () => readFile(tempPath),
          async commit({ space }, attachment) {
            const spaceDir = join(root, space);
            const createdSpaceDir = await mkdir(spaceDir, { recursive: true });
            await rename(tempPath, filePath(space, attachment));
            inFlight.delete(name);
            await syncDirectory(spaceDir);
            if (createdSpaceDir !== undefined) await syncDirectory(root);
          },
        });
        return { kind: "used", value };
      } finally {
        await release();
      }
    },

    async openStream(space, attachment) {
      const path = filePath(space, attachment);
      const info = await stat(path).catch((error: unknown) => {
        if (isMissing(error)) return undefined;
        throw error;
      });
      return info === undefined ? undefined : { stream: lazyFileStream(path), size: info.size };
    },

    remove: ({ space }, attachment) => rm(filePath(space, attachment), { force: true }),

    async sweepTemp(olderThanMs, now) {
      let removed = 0;
      for (const name of await listDir(tmpDir)) {
        if (inFlight.has(name)) continue;
        const path = join(tmpDir, name);
        if (!(await isStale(path, olderThanMs, now))) continue;
        await rm(path, { force: true });
        removed++;
      }
      return removed;
    },

    async staleFiles(olderThanMs, now) {
      const stale: { space: string; attachment: string }[] = [];
      for (const space of await listDir(root)) {
        if (!isUuid(space)) continue;
        for (const attachment of await listDir(join(root, space))) {
          if (isUuid(attachment) && (await isStale(filePath(space, attachment), olderThanMs, now))) {
            stale.push({ space, attachment });
          }
        }
      }
      return stale;
    },
  };
}

/** Flushes a directory's entries so a rename or new child inside it survives a crash before Postgres commits. */
async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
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

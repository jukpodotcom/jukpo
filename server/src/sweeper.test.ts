import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { describe, expect, test } from "vitest";
import { createDiskAttachmentVolume } from "./attachment-volume";
import type { Logger } from "./log";
import { startSweeper } from "./sweeper";

describe("startSweeper", () => {
  test("isolates failing expired-user sweeps so stale attachment temporary files are still removed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "jukpo-sweeper-"));
    const tmpDir = join(dir, ".tmp");
    await mkdir(tmpDir, { recursive: true });
    const staleTmp = join(tmpDir, randomUUID());
    await writeFile(staleTmp, Uint8Array.of(1));
    const old = new Date(Date.now() - 10 * 60 * 1000);
    await utimes(staleTmp, old, old);

    const events: { level: string; event: string; fields?: Record<string, unknown> }[] = [];
    const log: Logger = {
      info: (event, fields) => events.push({ level: "info", event, ...(fields ? { fields } : {}) }),
      warn: (event, fields) => events.push({ level: "warn", event, ...(fields ? { fields } : {}) }),
      error: (event, fields) => events.push({ level: "error", event, ...(fields ? { fields } : {}) }),
    };
    const closedSql = postgres({ host: "127.0.0.1", port: 1, max: 1, connect_timeout: 1 });
    await closedSql.end();

    const stop = startSweeper(closedSql, log, createDiskAttachmentVolume(dir), () => new Date(), 20);
    try {
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline && !events.some((entry) => entry.event === "sweeper_removed_attachments")) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(await readdir(tmpDir)).toEqual([]);
      expect(events).toContainEqual(
        expect.objectContaining({
          level: "error",
          event: "sweeper_error",
          fields: expect.objectContaining({ errand: "expired" }),
        }),
      );
      expect(events).toContainEqual({
        level: "info",
        event: "sweeper_removed_attachments",
        fields: { tmpRemoved: 1, filesRemoved: 0 },
      });
    } finally {
      stop();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

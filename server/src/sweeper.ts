// Periodic background sweeper that erases lapsed deleted Users (A14), prunes expired rate-limit rows,
// and removes orphan Attachment bytes (F6).
import type { Sql } from "postgres";
import { eraseLapsedUsers } from "./accounts";
import type { AttachmentBlobStore } from "./attachment-store";
import { sweepAttachments } from "./attachments";
import type { Logger } from "./log";
import { pruneExpiredTries } from "./tries";

const defaultIntervalMs = 5 * 60 * 1000;

export async function sweepExpired(sql: Sql, now: Date): Promise<{ users: number }> {
  const users = await eraseLapsedUsers(sql, now);
  await pruneExpiredTries(sql, now);
  return { users };
}

export function startSweeper(
  sql: Sql,
  log: Logger,
  attachments: AttachmentBlobStore,
  now: () => Date = () => new Date(),
  intervalMs = defaultIntervalMs,
): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const at = now();
      const { users } = await sweepExpired(sql, at);
      if (users > 0) log.info("sweeper_erased_users", { count: users });
      const { tmpRemoved, blobsRemoved } = await sweepAttachments(sql, attachments, at);
      if (tmpRemoved + blobsRemoved > 0) log.info("sweeper_removed_attachments", { tmpRemoved, blobsRemoved });
    } catch (error) {
      log.error("sweeper_error", { error: error instanceof Error ? error.message : String(error) });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

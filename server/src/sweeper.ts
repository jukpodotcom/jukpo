// Periodic background sweeper that erases lapsed deleted Users and the Spaces held for them (A14, D4), prunes expired
// rate-limit rows, and removes orphan Attachment bytes (F6).
import type { Sql } from "postgres";
import { eraseLapsedUsers } from "./accounts";
import type { AttachmentVolume } from "./attachment-volume";
import { sweepAttachments } from "./attachments";
import { purgeLapsedHolds } from "./space-members";
import type { Logger } from "./log";
import { pruneExpiredTries } from "./tries";

const defaultIntervalMs = 5 * 60 * 1000;

export async function sweepExpired(sql: Sql, now: Date): Promise<{ users: number }> {
  await purgeLapsedHolds(sql, now);
  const users = await eraseLapsedUsers(sql, now);
  await pruneExpiredTries(sql, now);
  return { users };
}

export function startSweeper(
  sql: Sql,
  log: Logger,
  attachments: AttachmentVolume,
  now: () => Date = () => new Date(),
  intervalMs = defaultIntervalMs,
): () => void {
  let running = false;
  const logError = (errand: string, error: unknown) =>
    log.error("sweeper_error", { errand, error: error instanceof Error ? error.message : String(error) });
  // Each errand catches its own error so one failing never skips the other.
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const at = now();
      try {
        const { users } = await sweepExpired(sql, at);
        if (users > 0) log.info("sweeper_erased_users", { count: users });
      } catch (error) {
        logError("expired", error);
      }
      try {
        const { tmpRemoved, filesRemoved } = await sweepAttachments(sql, attachments, at);
        if (tmpRemoved + filesRemoved > 0) log.info("sweeper_removed_attachments", { tmpRemoved, filesRemoved });
      } catch (error) {
        logError("attachments", error);
      }
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

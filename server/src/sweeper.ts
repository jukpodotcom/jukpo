// Periodic background sweeper that erases lapsed deleted Users (A14) and prunes expired rate-limit rows.
import type { Sql } from "postgres";
import { eraseLapsedUsers } from "./accounts";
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
  now: () => Date = () => new Date(),
  intervalMs = defaultIntervalMs,
): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const { users } = await sweepExpired(sql, now());
      if (users > 0) log.info("sweeper_erased_users", { count: users });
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

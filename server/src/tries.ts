// Exponential backoff rate limiting per username (U22) and per client network bucket (U23) without lockout.
import type { ISql } from "postgres";
import { networkBucket } from "./wire";

const tryWindowMs = 15 * 60 * 1000;
const firstWaitSeconds = 2;
const longestWaitSeconds = 60;
const perUsernameFreeTries = 5;
const perNetworkFreeTries = 20;

export type Guess<Found> =
  { kind: "right"; found: Found } | { kind: "wrong" } | { kind: "too-many-tries"; seconds: number };

/** Serializes secret guesses per network bucket so concurrent requests cannot bypass the try window. */
export async function guessFrom<Found>(
  tx: ISql,
  address: string,
  now: Date,
  guess: () => Promise<Found | undefined>,
): Promise<Guess<Found>> {
  const network = networkBucket(address);
  await tx`select pg_advisory_xact_lock(hashtextextended(${network}, 0))`;
  const cutoff = new Date(now.getTime() - tryWindowMs);
  await tx`delete from network_tries where network = ${network} and at <= ${cutoff}`;
  const tries = await tx<{ at: Date }[]>`select at from network_tries where network = ${network} order by at`;
  const seconds = secondsToWait(
    tries.map((wrong) => wrong.at),
    now,
    perNetworkFreeTries,
  );
  if (seconds > 0) return { kind: "too-many-tries", seconds };
  const found = await guess();
  if (found !== undefined) return { kind: "right", found };
  await tx`insert into network_tries (network, at) values (${network}, ${now})`;
  return { kind: "wrong" };
}

/** Checks a credential for a locked user row, tracking per-username failed tries and clearing on success (U22). */
export async function guessForUser(tx: ISql, userId: string, now: Date, check: () => boolean): Promise<Guess<true>> {
  const windowStart = new Date(now.getTime() - tryWindowMs);
  await tx`delete from failed_tries where user_id = ${userId} and at <= ${windowStart}`;
  const tries = await tx<{ at: Date }[]>`select at from failed_tries where user_id = ${userId} order by at`;
  const seconds = secondsToWait(
    tries.map((wrong) => wrong.at),
    now,
    perUsernameFreeTries,
  );
  if (seconds > 0) return { kind: "too-many-tries", seconds };
  if (!check()) {
    await tx`insert into failed_tries (user_id, at) values (${userId}, ${now})`;
    return { kind: "wrong" };
  }
  await tx`delete from failed_tries where user_id = ${userId}`;
  return { kind: "right", found: true };
}

/** Removes rate-limit rows older than the rolling try window across both tables. */
export async function pruneExpiredTries(sql: ISql, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - tryWindowMs);
  await sql`delete from network_tries where at <= ${cutoff}`;
  await sql`delete from failed_tries where at <= ${cutoff}`;
}

function secondsToWait(wrong: readonly Date[], now: Date, freeTries: number): number {
  const last = wrong.at(-1);
  if (last === undefined || wrong.length < freeTries) return 0;
  const wait = Math.min(longestWaitSeconds, firstWaitSeconds * 2 ** (wrong.length - freeTries));
  return Math.max(0, Math.ceil((last.getTime() + wait * 1000 - now.getTime()) / 1000));
}

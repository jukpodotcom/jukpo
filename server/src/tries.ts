// Exponential backoff rate limiting per username (U22) and per client network bucket (I10, U23) without permanent lockout.
import type { ISql } from "postgres";
import { networkBucket } from "./wire";

export type TryLimit = { freeTries: number; windowMs: number };

const windowMs = 15 * 60 * 1000;
const firstWaitSeconds = 2;
const longestWaitSeconds = 60;

export const perUsername: TryLimit = { freeTries: 5, windowMs };
export const perNetwork: TryLimit = { freeTries: 20, windowMs };

/** Returns whole seconds remaining before the next try may count, given wrong timestamps oldest first. */
export function secondsToWait(wrong: readonly Date[], now: Date, limit: TryLimit): number {
  const last = wrong.at(-1);
  if (last === undefined || wrong.length < limit.freeTries) return 0;
  const wait = Math.min(longestWaitSeconds, firstWaitSeconds * 2 ** (wrong.length - limit.freeTries));
  return Math.max(0, Math.ceil((last.getTime() + wait * 1000 - now.getTime()) / 1000));
}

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
  const cutoff = new Date(now.getTime() - perNetwork.windowMs);
  await tx`delete from network_tries where network = ${network} and at <= ${cutoff}`;
  const tries = await tx<{ at: Date }[]>`select at from network_tries where network = ${network} order by at`;
  const seconds = secondsToWait(
    tries.map((wrong) => wrong.at),
    now,
    perNetwork,
  );
  if (seconds > 0) return { kind: "too-many-tries", seconds };
  const found = await guess();
  if (found !== undefined) return { kind: "right", found };
  await tx`insert into network_tries (network, at) values (${network}, ${now})`;
  return { kind: "wrong" };
}

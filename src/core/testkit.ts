/**
 * Test support: events built by hand, with readable ids and an explicit clock,
 * so a test can say "device b, at time 5, renames the idea" and nothing else.
 * Not used by the app.
 */
import type { Id } from "./ids";
import { isStructuralKind, parseLine, type Draft, type Event, type Parsed } from "./events";

/** A valid id of kind `prefix` for a small number or a short name: tid("i", 1), tid("d", "a"). */
export function tid<P extends string>(prefix: P, n: number | string): Id<P> {
  const alphabet = "0123456789abcdefghjkmnpqrstvwxyz";
  let digits = "";
  if (typeof n === "number") for (let x = n; ; x = Math.floor(x / 32)) { digits = alphabet[x % 32]! + digits; if (x < 32) break; }
  else digits = n.toLowerCase().replace(/[^0-9a-hjkmnp-tv-z]/g, "z");
  return `${prefix}_${digits.padStart(12, "0").slice(-12)}` as Id<P>;
}

let serial = 0;

export interface At {
  dev?: string;
  /** [physical, counter] or just the physical part. */
  h?: number | [number, number];
  id?: string;
  /** Wall-clock time for display and the cold rule; defaults to the physical part of `h`. */
  at?: number;
}

/** One event: the draft, a device and a place in the order. */
export function ev(draft: Draft, at: At = {}): Event {
  const h = at.h === undefined ? [1, 0] : typeof at.h === "number" ? [at.h, 0] : at.h;
  const line = {
    id: tid("e", at.id ?? `x${++serial}`),
    v: 1,
    h,
    dev: tid("d", at.dev ?? "a"),
    at: at.at ?? h[0],
    tz: 0,
    ...(isStructuralKind(draft.kind) ? { map: true } : {}),
    ...draft,
  };
  const parsed = parseLine(JSON.stringify(line));
  if (parsed.kind !== "event") throw new Error(`testkit: ${draft.kind} does not parse: ${JSON.stringify(line)}`);
  return parsed.event;
}

export const parsedOf = (events: Event[]): Parsed[] => events.map((event) => ({ kind: "event", event }));

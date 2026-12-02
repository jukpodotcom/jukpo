/**
 * What every part of the record shares while it is open: the port, this
 * device's identity, the Spaces' scopes read so far, and the one queue that
 * orders this device's work. Also the one error type the record throws: its
 * code for a caller to branch on, its words for a learner, and, for a refused
 * Delete forever, the Spaces that still read the one asked for, as data. And
 * the one rule for whether the record and a Space may be written, with its
 * words (`writeRefusal`).
 *
 * Hides: how work on one device is ordered. Every call that reads or writes
 * runs after the one before, so two edits at once cannot both decide where a
 * new sibling goes from the same stale list, and a read never sees half an
 * operation.
 */
import type { Identity } from "../device/device";
import { Scope } from "./log";
import type { SpaceId } from "../ids";
import type { SpaceState } from "./replay";
import type { Port } from "../port";

type ErrorCode =
  | "read-only" // the record or the Space was made by a newer Jukpo, or is retired or deleted: nothing may be written
  | "damaged" // the record's own marker does not parse: it is left alone and the record does not open
  // the record has no marker and this is not a first run (this device wrote before, or the folder is not empty):
  // nothing is made
  | "missing"
  | "not-found" // a Space that has no create in its logs
  | "stale" // a change asked for what the Space no longer holds (another device changed it): nothing is written
  | "taken" // an area or idea added or renamed to a name the Space has now (names.ts): nothing is written
  | "invalid"; // an argument the core cannot act on

export class RecordError extends Error {
  /**
   * @param words what a learner may read: the message without its code.
   * @param readers the Spaces that still read the one Delete forever was asked for, which it would change; empty for
   * every other refusal.
   */
  constructor(
    readonly code: ErrorCode,
    readonly words: string,
    readonly readers: readonly SpaceId[] = [],
  ) {
    super(`${code}: ${words}`);
    this.name = "RecordError";
  }
}

/**
 * Each change `writeRefusal` judges: the statuses a Space may have for it, and why another is refused, in words a
 * learner reads.
 */
const WRITES = {
  edit: { may: ["live"], why: "only a live Space can be changed" },
  archive: { may: ["live"], why: "only a live Space can be archived" },
  unarchive: { may: ["archived"], why: "only an archived Space can be taken out of the Archive" },
  erase: { may: ["archived", "deleted"], why: "only an archived Space can be deleted forever" },
} as const satisfies Record<string, { may: readonly SpaceState["status"][]; why: string }>;

/**
 * Why `write` may not happen, or null if it may: the record made by a newer Jukpo, then (for `space`, as just read) a
 * Space with no events yet ("not-found"), one whose status `write` does not allow (with the reason), then one made by a
 * newer Jukpo. Every check that a write may happen is this one, so each says the same.
 */
export function writeRefusal(
  frozen: boolean,
  space?: Pick<SpaceState, "id" | "status" | "readOnly">,
  write: keyof typeof WRITES = "edit",
): RecordError | null {
  if (frozen) return new RecordError("read-only", "The record was made by a newer Jukpo: update to change it.");
  if (!space) return null;
  if (space.status === "waiting") return new RecordError("not-found", `${space.id} has no events yet`);
  const { why } = WRITES[write];
  const may: readonly SpaceState["status"][] = WRITES[write].may;
  if (!may.includes(space.status)) return new RecordError("read-only", `${space.id} is ${space.status}: ${why}`);
  if (space.readOnly) return new RecordError("read-only", "This Space was made by a newer Jukpo: update to change it.");
  return null;
}

import type { Rules } from "../learning/rules";

export interface Ctx {
  /** The learning rules in force: the app's, with this device's `rules.json` over them. */
  readonly rules: Rules;
  readonly port: Port;
  readonly identity: Identity;
  /** The record is in a newer format: nothing in it is written. */
  readonly frozen: boolean;
  /** Runs `job` after every earlier job has finished, whether it succeeded or not. */
  serial<T>(job: () => Promise<T>): Promise<T>;
  /** The scope of a Space's replay set; the same object on every call, so reading stays incremental. */
  scope(space: SpaceId): Scope;
  /** The record's own log (bridges). */
  readonly bridgeScope: Scope;
  /**
   * Reads what changed in every Space opened so far and the bridges, so a clone's events are seen before this device
   * writes anything.
   */
  refreshAll(): Promise<void>;
}

export function makeSerial(): Ctx["serial"] {
  let tail: Promise<unknown> = Promise.resolve();
  return (job) => {
    const run = tail.then(job, job);
    tail = run.catch(() => undefined);
    return run;
  };
}

export function makeScopes(
  port: Port,
  identity: Identity,
  discover: (space: SpaceId) => Promise<SpaceId[]>,
): Pick<Ctx, "scope" | "bridgeScope" | "refreshAll"> & {
  /**
   * Drops every Space's scope, to be read afresh: after an erasure, which a fold (it never forgets an event) cannot
   * follow.
   */
  forgetAll(): void;
} {
  const scopes = new Map<SpaceId, Scope>();
  const bridgeScope = new Scope(port, identity, {});
  return {
    forgetAll: () => scopes.clear(),
    refreshAll: async () => {
      for (const s of [...scopes.values(), bridgeScope]) await s.refresh();
    },
    scope: (space) => {
      let s = scopes.get(space);
      if (!s) scopes.set(space, (s = new Scope(port, identity, { space, discover })));
      return s;
    },
    bridgeScope,
  };
}

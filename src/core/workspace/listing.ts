/**
 * The record, and the reading of it whose Space list the window shows.
 *
 * Owns: opening the record; the reading shown, from which Home, a Space's page, search and Start's offer are drawn, so
 * each Space's logs are read once however many of them the window draws; reading it again (`read`), for a change made
 * here or one arriving by sync; and `act`, a change to the record followed by that read. Hides:
 * - that a read first sweeps what another device erased, and hands the Spaces the record says may be forgotten to
 *   `swept` without waiting for what is done with them, so a removal that fails or hangs never holds up the list;
 * - the change token and the minute: a read that finds nothing new (the window gaining the focus) does not bump
 *   `revision`, so no screen reads its Space again for it; a new minute counts as new, as what time decides changes
 *   with it;
 * - overtaken reads: a read overtaken by a later one already shown publishes no list (what it read is older), so it can
 *   neither send the learner Home from a Space the later one found nor forget what this device keeps for that Space;
 * - a reading asked for before the first is shown, shared by every screen that asks meanwhile;
 * - a Space stranded by an erasure on another device (record/stranded), said once.
 * A caller may rely on: one reading is one publication. The list, its revision, where the route goes when its Space is
 * gone (route.ts), the sidebar without the forgotten Spaces (`publish`) and anything to say go out in one `set`, so no
 * snapshot shows a list without its route; `shown` runs after that, and only for a reading shown. A new reading
 * replaces the old, never a guess that it is stale.
 */
import type { SpaceId } from "../ids";
import type { Port } from "../port";
import type { LearningRecord, Reading, SpaceEntry } from "../record/record";
import { openRecord } from "../record/record";
import { createStrandedWatch } from "../record/stranded";
import { recovered, type Route } from "./route";
import type { Parts, WindowState } from "./state";

/** What a reading shown changed, for those who keep something per Space or per route. */
export interface Shown {
  /** Spaces that are gone (no longer live, or no longer listed), in that order; one may be named twice. */
  readonly gone: readonly SpaceId[];
  readonly live: ReadonlySet<SpaceId>;
  /** The record's change token moved since the reading before (the first reading changes nothing). */
  readonly changed: boolean;
  /** The route as it was when the reading was published. */
  readonly from: Route;
  /** The route's Space was gone, and the route moved off it (route.ts). */
  readonly recovered: boolean;
}

export interface Listing {
  /** The record, once open; null before, or when it did not open. */
  record(): LearningRecord | null;
  /** Opens the record (and rejects if it cannot be). */
  open(): Promise<LearningRecord>;
  /** Every Space of the reading shown, whatever its status; none before the first. */
  entries(): readonly SpaceEntry[];
  /** The reading shown, or (before the first is) the one being made now; null while the record is not open. */
  reading(): Promise<Reading | null>;
  /** What every Space was called as last listed: what a Space that went is still called. */
  title(id: SpaceId): string | undefined;
  /**
   * Reads the record again and shows what it read. `force: false` (a re-read for focus) bumps `revision` only when
   * something is new.
   */
  read(force?: boolean): Promise<void>;
  /** Runs a change to the record, then reads it again; a failure is a notice. Nothing while the record is not open. */
  act(run: (r: LearningRecord) => Promise<void>): Promise<void>;
}

export interface ListingDeps {
  readonly port: Port;
  readonly state: WindowState;
  /** A Space held back from the lists (archive's Undo): the route leaves it as if it were gone. */
  readonly hidden: (id: SpaceId) => boolean;
  /** Publishes the sidebar without `forgettable`'s folder entries, with `change`, in one `set`. */
  readonly publish: (forgettable: ReadonlySet<SpaceId>, change: Partial<Parts>) => void;
  /** The Spaces the record says this device may forget what it keeps for; not waited for. */
  readonly swept: (forgettable: ReadonlySet<SpaceId>) => void;
  readonly shown: (shown: Shown) => void;
}

const STRANDED =
  "Some answers in your record belong to a Space whose beginning was deleted forever on another device. " +
  "They are kept in its folder, not shown.";

export function createListing({ port, state, hidden, publish, swept, shown }: ListingDeps): Listing {
  let record: LearningRecord | null = null;
  /** The record's reading whose Space list is shown. Null before the first. */
  let reading: Reading | null = null;
  const listed = (): readonly SpaceEntry[] => reading?.spaces ?? [];
  /**
   * A reading made before the first is shown, shared by every screen that asks meanwhile; dropped once a reading is
   * shown, or if it fails.
   */
  let pending: Promise<Reading> | null = null;
  const lastReading = async (r: LearningRecord): Promise<Reading> =>
    reading ??
    (pending ??= r.read().catch((e: unknown) => {
      pending = null;
      throw e;
    }));
  let lastSeen = "";
  /** The record's change token at the last read, without the minute: null before the first. */
  let lastToken: string | null = null;
  /** Reads begun, and the latest of them whose Space list is shown. */
  let readsBegun = 0;
  let readShown = 0;
  const stranded = createStrandedWatch();
  const titles = new Map<SpaceId, string>();

  /**
   * Reads the Space list. A deleted Space's folder entry is left: `arrange` ignores it, and it is right again if the
   * Space comes back by sync.
   */
  async function read(force = true): Promise<void> {
    if (!record) return;
    const mine = ++readsBegun;
    // What another device erased goes here too, before anything is listed.
    const sweep = await record.sweep();
    swept(sweep.forgettable);
    // The token and the list are of one moment (one reading), so a change can never look old.
    const pass = await record.read();
    // From here to `publish`, nothing waits.
    if (mine < readShown) {
      // A read asked for by a change outside the token (a dismissed offer) still has the pages read again.
      publish(sweep.forgettable, force ? { revision: state.snapshot().revision + 1 } : {});
      return;
    }
    readShown = mine;
    const { change, after } = reconcile(pass, sweep.erased.size > 0, force);
    reading = pass;
    pending = null;
    publish(sweep.forgettable, change);
    after();
  }

  /**
   * What one reading changes, worked out against the window as it is now and publishing nothing: `change` is all the
   * snapshot takes from it (the list is the reading's), and `after` is what follows from it, for once it is shown.
   */
  function reconcile(pass: Reading, erased: boolean, force: boolean): { change: Partial<Parts>; after: () => void } {
    const now = state.snapshot();
    const { token, spaces: all } = pass;
    const before = listed()
      .filter((s) => s.status === "live")
      .map((s) => s.id);
    for (const s of listed()) titles.set(s.id, s.title);
    const live = new Set(all.filter((s) => s.status === "live").map((s) => s.id));
    const strandedNow = stranded.check(all, erased, port.clock.now());
    // Only where marks are drawn (not Settings) does the minute count.
    const minute = now.route.page === "settings" ? "" : `@${Math.floor(port.clock.now() / 60_000)}`;
    const seen = `${token}${minute}`;
    const same = seen === lastSeen && now.status === "ready";
    lastSeen = seen;
    const changed = lastToken !== null && token !== lastToken;
    lastToken = token;
    // Asked of the route as it is now: a person who went somewhere while the record was being read must not be sent
    // Home by a route read before they moved.
    const from = now.route;
    const to = recovered(from, (s) => !live.has(s) || hidden(s));
    const change: Partial<Parts> = {
      ...(to ? { route: to } : {}),
      status: "ready",
      ...(force || !same ? { revision: now.revision + 1 } : {}),
      ...(strandedNow ? { notice: STRANDED } : {}),
    };
    const gone = [
      ...all.filter((s) => s.status !== "live").map((s) => s.id),
      ...before.filter((id) => !all.some((s) => s.id === id)),
    ];
    return { change, after: () => shown({ gone, live, changed, from, recovered: to !== null }) };
  }

  return {
    record: () => record,
    async open() {
      record = await openRecord(port);
      return record;
    },
    entries: listed,
    reading: async () => (record ? lastReading(record) : null),
    title: (id) => titles.get(id),
    read,
    async act(run) {
      if (!record) return;
      try {
        state.set({ notice: null });
        await run(record);
        await read();
      } catch (e) {
        state.fail(e);
      }
    },
  };
}

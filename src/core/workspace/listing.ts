/**
 * The record, and the one reading of it whose Space list the window shows, so each Space's logs are read once however
 * many screens draw it. Owns opening the record, reading again (`read`), and `act` (a change followed by that read).
 * Hides:
 * - that a read first sweeps what another device erased, and hands the forgettable Spaces to `swept` without waiting,
 *   so a removal that fails or hangs never holds up the list;
 * - the change token and the minute: a read that finds nothing new does not bump `revision`, but a new minute counts
 *   as new, as what time decides changes with it;
 * - overtaken reads: one overtaken by a later one already shown publishes no list, since what it read is older;
 * - that a reading asked for before the first is shown is shared by every screen asking meanwhile.
 * One reading is one publication: the list, its revision, the route's recovery, the sidebar and any notice go out in
 * one `set`, so no snapshot shows a list without its route; `shown` runs after, and only for a reading shown.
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
  /** Spaces no longer live or no longer listed; one may be named twice. */
  readonly gone: readonly SpaceId[];
  readonly live: ReadonlySet<SpaceId>;
  /** The record's change token moved since the reading before (the first reading changes nothing). */
  readonly changed: boolean;
  /** The route as it was when the reading was published. */
  readonly from: Route;
  /** The route's Space was gone, and the route moved off it. */
  readonly recovered: boolean;
}

export interface Listing {
  /** The record, once open; null before, or if it did not open. */
  record(): LearningRecord | null;
  /** Opens the record; rejects if it cannot be. */
  open(): Promise<LearningRecord>;
  /** Every Space of the reading shown, whatever its status. */
  entries(): readonly SpaceEntry[];
  /** The reading shown, or before the first the one being made now; null while the record is not open. */
  reading(): Promise<Reading | null>;
  /** What a Space was called as last listed, even once it is gone. */
  title(id: SpaceId): string | undefined;
  /** Reads the record again and shows it. `force: false` bumps `revision` only when something is new. */
  read(force?: boolean): Promise<void>;
  /**
   * Runs a change to the record, then reads it again; a failure is a notice. Does nothing while the record is not open.
   */
  act(run: (r: LearningRecord) => Promise<void>): Promise<void>;
}

export interface ListingDeps {
  readonly port: Port;
  readonly state: WindowState;
  /** A Space held back from the lists: the route leaves it as if it were gone. */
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
  let reading: Reading | null = null;
  const listed = (): readonly SpaceEntry[] => reading?.spaces ?? [];
  let pending: Promise<Reading> | null = null;
  const lastReading = async (r: LearningRecord): Promise<Reading> =>
    reading ??
    (pending ??= r.read().catch((e: unknown) => {
      pending = null;
      throw e;
    }));
  let lastSeen = "";
  let lastToken: string | null = null;
  let readsBegun = 0;
  let readShown = 0;
  const stranded = createStrandedWatch();
  const titles = new Map<SpaceId, string>();

  /**
   * Reads the Space list. A deleted Space's folder entry is left, so it is right again if the Space comes back by sync.
   */
  async function read(force = true): Promise<void> {
    if (!record) return;
    const mine = ++readsBegun;
    const sweep = await record.sweep();
    swept(sweep.forgettable);
    const pass = await record.read();
    // Nothing waits from here to `publish`.
    if (mine < readShown) {
      // A change outside the token (a dismissed offer) still has the pages read again.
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
   * What one reading changes, worked out against the window as it is now: `change` is what the snapshot takes, `after`
   * what follows once it is shown.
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
    // The minute counts only where marks are drawn (not Settings).
    const minute = now.route.page === "settings" ? "" : `@${Math.floor(port.clock.now() / 60_000)}`;
    const seen = `${token}${minute}`;
    const same = seen === lastSeen && now.status === "ready";
    lastSeen = seen;
    const changed = lastToken !== null && token !== lastToken;
    lastToken = token;
    // Asked of the route as it is now, so a learner who moved while the record was read is not sent Home.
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

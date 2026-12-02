/**
 * The Archive: archiving a Space with a time to undo it, unarchiving it, and Delete forever. Owns the hold: an
 * archived Space is held back for the rules' `undoSeconds`, and only then, or when the window closes, written.
 * Hides:
 * - that a Space held or being written is out of every list and its route leaves it at once, though the record still
 *   lists it live;
 * - one hold at a time: a second archiving writes the first, and Undo is always the latest archiving asked;
 * - that drafts under way in a Space going are ended before its archiving is written.
 * A crash during the hold loses the archiving (the Space stays), the safe way round. Nothing is erased but by `erase`.
 * No method throws: a refusal or failure is `snapshot().notice`, and a Space whose archiving failed comes back.
 */
import type { SpaceId } from "../ids";
import type { Rules } from "../learning/rules";
import { learnerMessage } from "../learner-message";
import type { SpaceEntry } from "../record/record";
import { writeRefusal } from "../record/record";
import type { Listing } from "./listing";
import { recovered, type Route } from "./route";
import type { Snapshot, WindowState } from "./state";
import { stillReadWords } from "./still-read";

/**
 * A Space in the Archive. `unarchivable` is false for one deleted before the Archive existed: it can only be deleted
 * forever. A Space another Space still reads (after a split or merge) is not listed.
 */
export interface ArchivedSpace {
  readonly entry: SpaceEntry;
  /** Whole days since it was archived; 0 is today. */
  readonly daysAgo: number;
  readonly unarchivable: boolean;
}

export interface Archive {
  /** Archives a live Space, undoably: it leaves the sidebar at once and is written by `commit`. */
  archive(id: SpaceId): Promise<void>;
  /** The Space just archived comes back as it was; nothing was written. */
  undo(): void;
  /** The undo time is over or the window is closing: the Space just archived is written. */
  commit(): Promise<void>;
  unarchive(id: SpaceId): Promise<void>;
  /** Delete forever, the only way anything is erased: here and, as they sync, on the other devices. */
  erase(id: SpaceId): Promise<void>;
}

export interface Archiving {
  readonly archive: Archive;
  /**
   * The live Spaces of `entries` the window shows: one held for Undo (`held`, by default the one now) or being written
   * is left out.
   */
  shown(entries: readonly SpaceEntry[], held?: Snapshot["pendingArchive"]): SpaceEntry[];
  /** A Space held for Undo or being written. */
  hidden(id: SpaceId): boolean;
}

export interface ArchiveDeps {
  readonly state: WindowState;
  readonly listing: Listing;
  readonly rules: () => Rules;
  readonly go: (route: Route) => void;
  readonly forgetDrafts: (id: SpaceId) => void;
  /** Forgets what this device keeps for the Spaces just erased here, before the record is read again. Never rejects. */
  readonly erased: (going: ReadonlySet<SpaceId>) => Promise<void>;
}

const DAY = 86_400_000;

/** The Archive's list, the most recently archived first. */
export function archivedOf(entries: readonly SpaceEntry[], now: number): ArchivedSpace[] {
  return entries
    .flatMap((entry) => {
      const { archivedAt } = entry;
      const inArchive = entry.status === "archived" || entry.status === "deleted";
      return inArchive && archivedAt !== null && !entry.stillRead ? [{ entry, archivedAt }] : [];
    })
    .sort((a, b) => b.archivedAt - a.archivedAt || (a.entry.id < b.entry.id ? -1 : 1))
    .map(({ entry, archivedAt }) => {
      const daysAgo = Math.max(0, Math.floor((now - archivedAt) / DAY));
      return { entry, daysAgo, unarchivable: entry.status === "archived" };
    });
}

export function createArchive({ state, listing, rules, go, forgetDrafts, erased }: ArchiveDeps): Archiving {
  const archiving = new Set<SpaceId>();
  let asks = 0;
  const hiddenBy = (held: Snapshot["pendingArchive"]) => (id: SpaceId) => id === held?.id || archiving.has(id);

  async function commit(): Promise<void> {
    const pending = state.snapshot().pendingArchive;
    if (!pending) return;
    archiving.add(pending.id);
    state.set({ pendingArchive: null });
    await write(pending.id);
  }

  async function write(id: SpaceId): Promise<void> {
    archiving.add(id);
    forgetDrafts(id);
    await listing.act((r) => r.archiveSpace(id));
    archiving.delete(id);
    state.set({});
  }

  return {
    shown: (entries, held = state.snapshot().pendingArchive) =>
      entries.filter((s) => s.status === "live" && !hiddenBy(held)(s.id)),
    hidden: (id) => hiddenBy(state.snapshot().pendingArchive)(id),
    archive: {
      async archive(id) {
        const record = listing.record();
        const entry = listing.entries().find((s) => s.id === id && s.status === "live");
        if (!record || !entry) return;
        const refused = writeRefusal(record.readOnly, entry, "archive");
        if (refused) return state.set({ notice: learnerMessage(refused) });
        const ask = ++asks;
        archiving.add(id);
        const to = recovered(state.snapshot().route, (s) => s === id);
        if (to) go(to);
        state.set({ notice: null, revision: state.snapshot().revision + 1 });
        // One hold at a time, Undo for the latest asked: what was held is written first, and an archiving overtaken
        // by a newer one is written as a second archiving writes the first.
        while (state.snapshot().pendingArchive && ask === asks) await commit();
        if (ask !== asks) return write(id);
        archiving.delete(id);
        state.set({ pendingArchive: { id, title: entry.title, seconds: rules().undoSeconds } });
      },
      undo() {
        if (state.snapshot().pendingArchive)
          state.set({ pendingArchive: null, revision: state.snapshot().revision + 1 });
      },
      commit,
      async unarchive(id) {
        await listing.act((r) => r.unarchiveSpace(id));
      },
      async erase(id) {
        await listing.act(async (r) => {
          // What this device keeps goes with them, not at the read after, so a crash between leaves nothing behind.
          const going = await r.eraseSpace(id).catch((e: unknown) => {
            throw stillReadWords(e, id, (sid) => listing.entries().find((s) => s.id === sid)?.title);
          });
          await erased(new Set(going));
        });
      },
    },
  };
}

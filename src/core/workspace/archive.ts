/**
 * The Archive: archiving a Space with a time to undo it, unarchiving it, and Delete forever.
 *
 * Owns: the hold. An archived Space is held back for the rules' `undoSeconds` (the window's toast counts them and calls
 * `commit`; Undo calls `undo`), and only then, or when the window closes, is written to the Archive.
 * Hides:
 * - that a Space held, or being written, is out of every list (`shown`) and its route leaves it at once, though the
 *   record still lists it live: Home and the pages read again for it (`revision`);
 * - one hold at a time: a second archiving writes the first, and Undo is always the latest archiving asked, however
 *   their writes interleave;
 * - that drafts under way in a Space going are ended before its archiving is written, so nothing is written to it
 *   after.
 * A crash or a kill during the hold loses the archiving (the Space stays), the safe way round. Nothing is ever erased
 * but by `erase`; one another device deleted forever is erased here when the record is read again (listing.ts). A
 * caller may rely on: no method throws; a refusal or a failure is `snapshot().notice`, and a Space whose archiving
 * failed comes back.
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
 * A Space in the Archive. `unarchivable` is false for one deleted before the Archive existed (that delete is final): it
 * can only be deleted forever. A Space another Space still reads (it was split or merged into it) is not listed.
 */
export interface ArchivedSpace {
  readonly entry: SpaceEntry;
  /** Whole days since it was archived, as of when the list was drawn: 0 is "today". */
  readonly daysAgo: number;
  readonly unarchivable: boolean;
}

export interface Archive {
  /**
   * Archives a live Space, undoably: it goes from the sidebar at once and is written to the Archive by `commit` (a
   * second archiving commits the first).
   */
  archive(id: SpaceId): Promise<void>;
  /** Undo: the Space just archived comes back as it was; nothing was written. */
  undo(): void;
  /** The undo time is over (or the window is closing): the Space just archived is written to the Archive. */
  commit(): Promise<void>;
  /** The Archive's Unarchive. */
  unarchive(id: SpaceId): Promise<void>;
  /** The Archive's Delete forever, the only way anything is erased: on this device and, as they sync, on the others. */
  erase(id: SpaceId): Promise<void>;
}

/** The Archive, and what the rest of the workspace asks of its hold. */
export interface Archiving {
  readonly archive: Archive;
  /**
   * The live Spaces of `entries` the window shows: one held for Undo (`held`, the one shown now if not said) or being
   * written is left out.
   */
  shown(entries: readonly SpaceEntry[], held?: Snapshot["pendingArchive"]): SpaceEntry[];
  /** A Space held for Undo or being written. */
  hidden(id: SpaceId): boolean;
}

export interface ArchiveDeps {
  readonly state: WindowState;
  readonly listing: Listing;
  readonly rules: () => Rules;
  /** Where the window goes when the route's Space is archived. */
  readonly go: (route: Route) => void;
  /** Ends the drafts under way in a Space that is going. */
  readonly forgetDrafts: (id: SpaceId) => void;
  /**
   * What this device keeps for the Spaces just erased here: forgotten before the record is read again. Never rejects.
   */
  readonly erased: (going: ReadonlySet<SpaceId>) => Promise<void>;
}

const DAY = 86_400_000;

/** The Archive's list, worked out from every Space listed: the most recently archived first. */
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
  /** Spaces whose archiving is being written: out of every list, as while held, until the read after the write. */
  const archiving = new Set<SpaceId>();
  /** Archivings asked so far: the latest one asked is the one held for Undo. */
  let asks = 0;
  const hiddenBy = (held: Snapshot["pendingArchive"]) => (id: SpaceId) => id === held?.id || archiving.has(id);

  /** Writes the archiving that was waiting for its undo time to pass, if there is one. */
  async function commit(): Promise<void> {
    const pending = state.snapshot().pendingArchive;
    if (!pending) return;
    archiving.add(pending.id);
    state.set({ pendingArchive: null });
    await write(pending.id);
  }

  /** Writes a Space's archiving; it stays out of the lists meanwhile, and comes back only if the write failed. */
  async function write(id: SpaceId): Promise<void> {
    archiving.add(id);
    // Drafts under way in it are ended first: nothing they were doing may be written to a Space that is going.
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
        // It leaves every list at once (Home and the pages read again: `revision`), and its route with it.
        const ask = ++asks;
        archiving.add(id);
        const to = recovered(state.snapshot().route, (s) => s === id);
        if (to) go(to);
        state.set({ notice: null, revision: state.snapshot().revision + 1 });
        // One hold at a time, and its Undo is the latest archiving asked: what was held (or came to be held while an
        // earlier one was written) is written first; an archiving overtaken meanwhile by a newer one is written as a
        // second archiving writes the first.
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
          // What this device keeps for the erased Spaces goes with them, not at the read after: a crash between leaves
          // nothing behind.
          const going = await r.eraseSpace(id).catch((e: unknown) => {
            throw stillReadWords(e, id, (sid) => listing.entries().find((s) => s.id === sid)?.title);
          });
          await erased(new Set(going));
        });
      },
    },
  };
}

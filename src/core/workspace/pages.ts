/**
 * What each page, and the search, reads of the record. Hides that every read but History's and the big picture's is
 * drawn from the one reading the window shows (listing.ts), which Spaces a page lists, and the orders. Callers may
 * rely on: nothing is kept between reads (read again when `revision` moves); a read while the record is not open is
 * empty, never a failure.
 */
import type { IdeaId, SpaceId } from "../ids";
import { learningOf, type SpaceLearning } from "../learning";
import type { Rules } from "../learning/rules";
import type { Port } from "../port";
import { dayOf } from "../record/calendar";
import { activityOf, type ActivityDay, type HistoryEntry } from "../record/history";
import type { BridgeView, Reading, SpaceBridge, SpaceEntry } from "../record/record";
import type { SpaceState } from "../record/replay";
import { searchItems, type SearchItem } from "../spaces/search";
import { canSplitSpace, type Offer } from "../spaces/splits";
import { inSidebarOrder } from "../sidebar/store";
import type { Archiving } from "./archive";
import type { Listing } from "./listing";
import type { WindowState } from "./state";

/**
 * A Space's page: its state, and its bridges to ideas in other Spaces (dismissed ones included, to be shown as
 * dismissed).
 */
export interface SpaceView {
  readonly state: SpaceState;
  readonly learning: SpaceLearning;
  readonly bridges: readonly SpaceBridge[];
  /** Splits and merges the Space is offered now, leaving out those dismissed in the last 30 days. */
  readonly offers: readonly Offer[];
  /** Whether it has more than one area to split into Spaces. */
  readonly canSplit: boolean;
}

/** A live Space as Home and All notes read it, with how its ideas stand as of the minute it was read. */
export interface SpaceRead {
  readonly entry: SpaceEntry;
  readonly state: SpaceState;
  readonly learning: SpaceLearning;
}

/** Home: every live Space, the one most recently worked in first, with the bridges and the days that had activity. */
export interface HomeView {
  readonly spaces: readonly SpaceRead[];
  readonly bridges: readonly BridgeView[];
  readonly activity: readonly ActivityDay[];
  /** Today, for the person using it: "2026-11-22". */
  readonly today: string;
}

/** All notes as its page reads it: every live Space in the sidebar's order, closed folders included. */
export interface NotesPageRead {
  readonly spaces: readonly SpaceRead[];
}

/** History as its page reads it: the lines, oldest first, and how each line's Space looks. */
export interface HistoryRead {
  readonly entries: readonly HistoryEntry[];
  /** The entries counted by day, for the activity grid. */
  readonly activity: readonly ActivityDay[];
  readonly spaces: ReadonlyMap<
    SpaceId,
    { readonly title: string; readonly icon: string | null; readonly colour: string | null }
  >;
  /** Today, for the person using it: "2026-11-22". */
  readonly today: string;
}

export interface Pages {
  /** A Space as its page shows it, read now; null while the record is not open. */
  space(id: SpaceId): Promise<SpaceView | null>;
  home(): Promise<HomeView>;
  /**
   * History: one Space's, or (null) every Space's not erased, archived ones included. Read only when History is opened.
   */
  history(id: SpaceId | null): Promise<HistoryRead>;
  /** A Space's answers and changes by day, kept until its logs change. */
  activity(id: SpaceId): Promise<readonly ActivityDay[]>;
  /** The Space's big picture as Markdown, or null while it has none or it cannot be read. */
  overview(id: SpaceId): Promise<string | null>;
  /**
   * All notes: the Spaces, from the one reading. Null until the window has first read the record, which is not the same
   * as no notes.
   */
  notes(): Promise<NotesPageRead | null>;
  /** Every Space, area and idea, in the sidebar's order. */
  search(): Promise<SearchItem[]>;
  /** The notes with text, read after `search` because reading them takes longer. */
  searchNotes(): Promise<SearchItem[]>;
}

export interface PageReads {
  readonly pages: Pages;
  /** The Spaces All notes holds, in its order. */
  allNotes(): Promise<SpaceId[]>;
}

export interface PagesDeps {
  readonly clock: Port["clock"];
  readonly state: WindowState;
  readonly listing: Listing;
  readonly archiving: Pick<Archiving, "shown">;
  readonly offers: (state: SpaceState) => readonly Offer[];
  /** Whether an idea's material was read lately: a due note so read is covered in the search. */
  readonly recent: (space: SpaceId, idea: IdeaId) => boolean;
}

const spaceReads = (pass: Reading, rules: Rules, entries: readonly SpaceEntry[], now: number): Promise<SpaceRead[]> =>
  Promise.all(
    entries.map(async (entry) => {
      const state = await pass.state(entry.id);
      return { entry, state, learning: learningOf(state, rules, now) };
    }),
  );

export function createPages({ clock, state, listing, archiving, offers, recent }: PagesDeps): PageReads {
  const dayAt = (at: number): string => dayOf(at, clock.utcOffset(at));
  /** What search goes through: the live Spaces in the sidebar's order, closed folders included. */
  const searchOrder = (): SpaceEntry[] => inSidebarOrder(state.snapshot().spaces, state.snapshot().sidebar);
  /** What All notes holds: the live Spaces of one reading, in search's order, without one held for archive's Undo. */
  const notesOrder = (pass: Reading): SpaceEntry[] => {
    const shown = new Set(archiving.shown(pass.spaces).map((s) => s.id));
    return searchOrder().filter((e) => shown.has(e.id));
  };

  return {
    async allNotes() {
      const pass = await listing.reading();
      return pass ? notesOrder(pass).map((s) => s.id) : [];
    },
    pages: {
      async space(id) {
        const record = listing.record();
        const pass = await listing.reading();
        if (!record || !pass) return null;
        const state = await pass.state(id);
        return {
          state,
          learning: learningOf(state, record.rules, clock.now()),
          bridges: await pass.bridgesOf(state),
          offers: offers(state),
          canSplit: canSplitSpace(state),
        };
      },
      async home() {
        const now = clock.now();
        const today = dayAt(now);
        const record = listing.record();
        const pass = await listing.reading();
        if (!record || !pass) return { spaces: [], bridges: [], activity: [], today };
        const states = await spaceReads(pass, record.rules, archiving.shown(pass.spaces), now);
        const when = (e: SpaceEntry) => e.lastActivity ?? e.created ?? 0;
        states.sort((a, b) => when(b.entry) - when(a.entry) || (a.entry.id < b.entry.id ? -1 : 1));
        // Only bridges between the Spaces shown: one into a Space held for Undo would lead nowhere.
        const shown = new Set(states.flatMap((s) => s.state.areas.flatMap((a) => a.ideas.map((i): string => i.id))));
        const bridges = (await pass.bridges()).filter((b) => shown.has(b.ends[0]) && shown.has(b.ends[1]));
        return { spaces: states, bridges, activity: await pass.activity(), today };
      },
      async history(id) {
        const today = dayAt(clock.now());
        const shown = [
          ...listing.entries().filter((s) => s.status === "live"),
          ...state.snapshot().archive.map((t) => t.entry),
        ].filter((e) => id === null || e.id === id);
        const spaces = new Map(shown.map((e) => [e.id, { title: e.title, icon: e.icon, colour: e.colour }] as const));
        const r = listing.record();
        if (!r) return { entries: [], activity: [], spaces, today };
        const lists = await Promise.all(
          (id === null ? [...spaces.keys()] : [id]).map((s) =>
            r
              .space(s)
              .history()
              .catch(() => []),
          ),
        );
        const entries = lists.flat();
        return { entries, activity: activityOf(entries), spaces, today };
      },
      async activity(id) {
        return (await listing.reading())?.activity(id) ?? [];
      },
      async overview(id) {
        return (
          listing
            .record()
            ?.space(id)
            .teaching.overview()
            .catch(() => null) ?? null
        );
      },
      async notes() {
        if (state.snapshot().status === "loading") return null;
        const record = listing.record();
        const pass = await listing.reading();
        if (!record || !pass) return { spaces: [] };
        return { spaces: await spaceReads(pass, record.rules, notesOrder(pass), clock.now()) };
      },
      async search() {
        const pass = await listing.reading();
        if (!pass) return [];
        return searchItems(
          await Promise.all(searchOrder().map((s) => pass.state(s.id))),
          state.snapshot().sidebar.folders,
        );
      },
      async searchNotes() {
        const pass = await listing.reading();
        if (!pass) return [];
        const inOrder = searchOrder();
        const states = await Promise.all(inOrder.map((s) => pass.state(s.id)));
        const notes = new Map(
          await Promise.all(inOrder.map(async (s) => [s.id, await pass.notes(s.id).catch(() => [])] as const)),
        );
        return searchItems(states, state.snapshot().sidebar.folders, notes, recent).filter((i) => i.group === "Notes");
      },
    },
  };
}

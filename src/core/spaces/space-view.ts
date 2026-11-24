/**
 * How a learner left each Space's page: which areas they unfolded or folded, the
 * "Revisits only" switch, whether the full graph was open and which idea was chosen in it
 * (all kept on this device, so a restart finds the Space as it was left), and, for as long as the
 * window lives, where the page was scrolled and where the graph's camera was.
 * Per Space, so one Space's state never shows in another.
 *
 * Hides: that the first four are kept on this device (in the notes' device file, whose shape and
 * reading are notes-device.ts's) and the rest only in memory (a scroll or a pan is too often changed to write each time); that a Space or area that is gone is dropped from both
 * (stale ids are never an error, they are forgotten); and that a Space never seen reads as
 * `FRESH`. A caller reads a Space's state, changes a part of it, and says which Spaces and
 * areas still exist. What an explicit target (a search result, Back) shows is the route's, and
 * the page lets it win over what is remembered here.
 */
import { isDefaultKept, type KeptView, type NotesDevice } from "../notes/notes-device";

export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

/** The part kept for the session. */
export interface SessionView {
  readonly scroll: number;
  readonly camera: Camera | null;
}

export type SpaceViewState = KeptView & SessionView;

export const FRESH: SpaceViewState = { areas: {}, revisitsOnly: false, graph: false, idea: null, scroll: 0, camera: null };

export interface SpaceViews {
  get(space: string): SpaceViewState;
  /** Changes some of a Space's state, apart from its areas (see `setAreaOpen`). */
  set(space: string, change: Partial<Omit<SpaceViewState, "areas">>): void;
  /** The learner unfolded (`open`) or folded one area of a Space; the others' choices stay as they were. */
  setAreaOpen(space: string, area: string, open: boolean): void;
  /** Forgets every Space not in `live` (deleted, split away, merged). */
  keepSpaces(live: readonly string[]): void;
  /** Forgets the choices of areas not in `live` for this Space. */
  keepAreas(space: string, live: readonly string[]): void;
}

export function createSpaceViews(notes: NotesDevice): SpaceViews {
  const session = new Map<string, SessionView>();
  const get = (space: string): SpaceViewState => ({ ...FRESH, ...(notes.get().spaces[space] ?? {}), ...(session.get(space) ?? {}) });
  const kept = (state: SpaceViewState): KeptView => ({ areas: state.areas, revisitsOnly: state.revisitsOnly, graph: state.graph, idea: state.idea });
  const keep = (space: string, kept: KeptView) =>
    notes.update((d) => {
      const rest = Object.fromEntries(Object.entries(d.spaces).filter(([s]) => s !== space));
      return { ...d, spaces: isDefaultKept(kept) ? rest : { ...rest, [space]: kept } };
    });
  return {
    get,
    set(space, change) {
      const now = get(space);
      const next = { ...now, ...change };
      session.set(space, { scroll: next.scroll, camera: next.camera });
      if (next.revisitsOnly !== now.revisitsOnly || next.graph !== now.graph || next.idea !== now.idea) keep(space, kept(next));
    },
    setAreaOpen(space, area, open) {
      const now = get(space);
      if (now.areas[area] !== open) keep(space, kept({ ...now, areas: { ...now.areas, [area]: open } }));
    },
    keepSpaces(live) {
      const alive = new Set(live);
      for (const space of [...session.keys()]) if (!alive.has(space)) session.delete(space);
      const kept = notes.get().spaces;
      if (Object.keys(kept).some((s) => !alive.has(s))) notes.update((d) => ({ ...d, spaces: Object.fromEntries(Object.entries(d.spaces).filter(([s]) => alive.has(s))) }));
    },
    keepAreas(space, live) {
      const alive = new Set(live);
      const now = get(space);
      const areas = Object.fromEntries(Object.entries(now.areas).filter(([a]) => alive.has(a)));
      if (Object.keys(areas).length !== Object.keys(now.areas).length) keep(space, kept({ ...now, areas }));
    },
  };
}

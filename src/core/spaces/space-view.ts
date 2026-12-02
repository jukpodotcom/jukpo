/**
 * How a learner left each Space's page: which areas they unfolded or folded,
 * whether the full graph was open and which idea was chosen in it
 * (all kept on this device, so a restart finds the Space as it was left), and, for as long as the
 * window lives, where the page was scrolled and where the graph's camera was, with the picture it was set on.
 * Per Space, so one Space's state never shows in another.
 *
 * Hides: that the first three are kept on this device (in the notes' device file, whose shape and reading are
 * notes-device.ts's) and the rest only in memory (a scroll or a pan is too often changed to write each time); that a
 * Space or area that is gone is dropped from both (stale ids are never an error, they are forgotten); and that a Space
 * never seen reads as `FRESH`. A caller reads a Space's state, changes a part of it, and says which Spaces and areas
 * still exist. What an explicit target (a search result, Back) shows is the route's, and it wins over what is
 * remembered here: `opening` is what the page puts back given its route.
 */
import { isDefaultKept, type KeptView, type NotesDevice } from "../notes/notes-device";

export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

/**
 * The graph's camera and the picture it was set on (`layout`: the layout's signature, which this module never reads),
 * so a caller puts it back only on the same picture.
 */
export interface KeptCamera {
  readonly at: Camera;
  readonly layout: string;
}

/** The part kept for the session. */
interface SessionView {
  readonly scroll: number;
  readonly camera: KeptCamera | null;
}

type SpaceViewState = KeptView & SessionView;

export const FRESH: SpaceViewState = { areas: {}, graph: false, idea: null, scroll: 0, camera: null };

/** What a Space's page puts back as it opens. */
export interface Opening {
  /** The full graph was open. */
  readonly graph: boolean;
  /** The idea chosen in that graph, to choose again if the Space still has it. */
  readonly idea: string | null;
  /** Where the page was scrolled; null when the route names an idea or area (that scrolls to itself). */
  readonly scroll: number | null;
}

export interface SpaceViews {
  get(space: string): SpaceViewState;
  /**
   * How the page of `space` opens on `route`: as it was left, unless the route names an idea or an area, which then
   * shows instead. (The graph's camera is read with `get` as the graph opens, which may be long after the page did.)
   */
  opening(space: string, route: { readonly idea?: string; readonly area?: string }): Opening;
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
  const get = (space: string): SpaceViewState => ({
    ...FRESH,
    ...(notes.get().spaces[space] ?? {}),
    ...(session.get(space) ?? {}),
  });
  const kept = (state: SpaceViewState): KeptView => ({ areas: state.areas, graph: state.graph, idea: state.idea });
  const keep = (space: string, kept: KeptView) =>
    notes.update((d) => {
      const rest = Object.fromEntries(Object.entries(d.spaces).filter(([s]) => s !== space));
      return { ...d, spaces: isDefaultKept(kept) ? rest : { ...rest, [space]: kept } };
    });
  return {
    get,
    opening(space, route) {
      const left = get(space);
      if (route.idea || route.area) return { graph: false, idea: null, scroll: null };
      return { graph: left.graph, idea: left.graph ? left.idea : null, scroll: left.scroll };
    },
    set(space, change) {
      const now = get(space);
      const next = { ...now, ...change };
      session.set(space, { scroll: next.scroll, camera: next.camera });
      if (next.graph !== now.graph || next.idea !== now.idea) keep(space, kept(next));
    },
    setAreaOpen(space, area, open) {
      const now = get(space);
      if (now.areas[area] !== open) keep(space, kept({ ...now, areas: { ...now.areas, [area]: open } }));
    },
    keepSpaces(live) {
      const alive = new Set(live);
      for (const space of [...session.keys()]) if (!alive.has(space)) session.delete(space);
      const kept = notes.get().spaces;
      if (Object.keys(kept).some((s) => !alive.has(s)))
        notes.update((d) => ({
          ...d,
          spaces: Object.fromEntries(Object.entries(d.spaces).filter(([s]) => alive.has(s))),
        }));
    },
    keepAreas(space, live) {
      const alive = new Set(live);
      const now = get(space);
      const areas = Object.fromEntries(Object.entries(now.areas).filter(([a]) => alive.has(a)));
      if (Object.keys(areas).length !== Object.keys(now.areas).length) keep(space, kept({ ...now, areas }));
    },
  };
}

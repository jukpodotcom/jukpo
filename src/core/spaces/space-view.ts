/**
 * How a learner left each Space's page, per Space: folded areas and the open graph's idea are kept on this device (in
 * notes-device.ts's file), while scroll and the graph's camera last only as long as the window.
 *
 * Hides that the second part stays in memory (a scroll or pan changes too often to write), that gone Spaces and areas
 * are forgotten rather than an error, and that a Space never seen reads as `FRESH`. A route that names an idea or area
 * wins over what is remembered here: `opening` says what the page puts back.
 */
import { isDefaultKept, type KeptView, type NotesDevice } from "../notes/notes-device";

export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

/** The graph's camera and the layout signature it was set on, so it is put back only on the same picture. */
export interface KeptCamera {
  readonly at: Camera;
  readonly layout: string;
}

interface SessionView {
  readonly scroll: number;
  readonly camera: KeptCamera | null;
}

type SpaceViewState = KeptView & SessionView;

export const FRESH: SpaceViewState = { areas: {}, graph: false, idea: null, scroll: 0, camera: null };

/** What a Space's page puts back as it opens. */
export interface Opening {
  readonly graph: boolean;
  /** The idea chosen in the graph, to choose again if the Space still has it. */
  readonly idea: string | null;
  /** Where the page was scrolled; null when the route names an idea or area (that scrolls to itself). */
  readonly scroll: number | null;
}

export interface SpaceViews {
  get(space: string): SpaceViewState;
  /** How the page opens on `route`: as it was left, unless the route names an idea or an area. */
  opening(space: string, route: { readonly idea?: string; readonly area?: string }): Opening;
  set(space: string, change: Partial<Omit<SpaceViewState, "areas">>): void;
  setAreaOpen(space: string, area: string, open: boolean): void;
  /** Forgets every Space not in `live`. */
  keepSpaces(live: readonly string[]): void;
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

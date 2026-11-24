/**
 * How a learner left each Space's page: which areas they unfolded or folded, the
 * "Revisits only" switch, whether the full graph was open and which idea was chosen in it
 * (all kept on this device, so a restart finds the Space as it was left), and, for as long as the
 * window lives, where the page was scrolled and where the graph's camera was.
 * Per Space, so one Space's state never shows in another.
 *
 * Hides: that the first four are kept on this device (in the notes' device file, validated when
 * read) and the rest only in memory (a scroll or a pan is too often changed to write each time); that a Space or area that is gone is dropped from both
 * (stale ids are never an error, they are forgotten); and that a Space never seen reads as
 * `FRESH`. A caller reads a Space's state, changes a part of it, and says which Spaces and
 * areas still exist. What an explicit target (a search result, Back) shows is the route's, and
 * the page lets it win over what is remembered here.
 */
import type { NotesDevice } from "../notes/notes-device";

export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

/** The part kept on the device: an area's explicit choice (true: unfolded, false: folded; absent: the page's default) and the switch. */
export interface KeptView {
  readonly areas: Readonly<Record<string, boolean>>;
  readonly revisitsOnly: boolean;
  /** The full graph was open, and the idea chosen in it. */
  readonly graph: boolean;
  readonly idea: string | null;
}

/** The part kept for the session. */
export interface SessionView {
  readonly scroll: number;
  readonly camera: Camera | null;
}

export type SpaceViewState = KeptView & SessionView;

export const FRESH: SpaceViewState = { areas: {}, revisitsOnly: false, graph: false, idea: null, scroll: 0, camera: null };

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isDefault = (k: KeptView) => !k.revisitsOnly && !k.graph && k.idea === null && Object.keys(k.areas).length === 0;

/** Any value as the device's record of kept views: what is not well-formed is left out, field by field. */
export function parseKept(raw: unknown): Record<string, KeptView> {
  const out: Record<string, KeptView> = {};
  if (!isObject(raw)) return out;
  for (const [space, v] of Object.entries(raw)) {
    if (!isObject(v)) continue;
    const areas: Record<string, boolean> = {};
    if (isObject(v["areas"])) for (const [a, open] of Object.entries(v["areas"])) if (typeof open === "boolean") areas[a] = open;
    const kept: KeptView = { areas, revisitsOnly: v["revisitsOnly"] === true, graph: v["graph"] === true, idea: typeof v["idea"] === "string" ? v["idea"] : null };
    if (!isDefault(kept)) out[space] = kept;
  }
  return out;
}

export interface SpaceViews {
  get(space: string): SpaceViewState;
  /** Changes some of a Space's state; one change in an area's choice is `{ areas: { ...get(space).areas, [id]: open } }`. */
  set(space: string, change: Partial<SpaceViewState>): void;
  /** Forgets every Space not in `live` (deleted, split away, merged). */
  keepSpaces(live: readonly string[]): void;
  /** Forgets the choices of areas not in `live` for this Space. */
  keepAreas(space: string, live: readonly string[]): void;
}

export function createSpaceViews(notes: NotesDevice): SpaceViews {
  const session = new Map<string, SessionView>();
  const get = (space: string): SpaceViewState => ({ ...FRESH, ...(notes.get().spaces[space] ?? {}), ...(session.get(space) ?? {}) });
  const keep = (space: string, kept: KeptView) =>
    notes.update((d) => {
      const rest = Object.fromEntries(Object.entries(d.spaces).filter(([s]) => s !== space));
      return { ...d, spaces: isDefault(kept) ? rest : { ...rest, [space]: kept } };
    });
  return {
    get,
    set(space, change) {
      const now = get(space);
      const next = { ...now, ...change };
      session.set(space, { scroll: next.scroll, camera: next.camera });
      if (next.revisitsOnly !== now.revisitsOnly || next.areas !== now.areas || next.graph !== now.graph || next.idea !== now.idea) keep(space, { areas: next.areas, revisitsOnly: next.revisitsOnly, graph: next.graph, idea: next.idea });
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
      if (Object.keys(areas).length !== Object.keys(now.areas).length) keep(space, { areas, revisitsOnly: now.revisitsOnly, graph: now.graph, idea: now.idea });
    },
  };
}

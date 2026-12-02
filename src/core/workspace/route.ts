/**
 * Where the window is: the page (`Route`) and, on Settings, which section. Hides route recovery: a page in a Space that
 * is gone is replaced by Home, never an error; All notes showing a note of a gone Space stays and shows none.
 * `recovered` is pure and says null when the route may stay.
 */
import type { IdeaId, SpaceId } from "../ids";
import type { HistoryShow } from "../record/timeline";
import type { AreaView } from "../record/replay";

/**
 * History, filtered by Space, day and kind of line. The filter is the route's, so an idea opened from a row comes back
 * to History as it was.
 */
export interface HistoryRoute {
  readonly page: "history";
  readonly space: SpaceId | null;
  readonly day: string | null;
  readonly show: HistoryShow;
}

/** `area` names the area to unfold, Unsorted included. */
export type Route =
  | { readonly page: "home" }
  | { readonly page: "space"; readonly space: SpaceId; readonly area?: AreaView["id"]; readonly idea?: IdeaId }
  /** One idea, to study freely. `back` is History as it was left, when the idea was opened from one of its rows. */
  | { readonly page: "idea"; readonly space: SpaceId; readonly idea: IdeaId; readonly back?: HistoryRoute }
  | HistoryRoute
  | { readonly page: "sitting"; readonly space: SpaceId }
  | { readonly page: "settings" }
  | { readonly page: "archive" }
  /** All notes, and the one shown (`note` is the notebook's key). Not a page in a Space: it leaves no place in one. */
  | NotesRoute;

export interface NotesRoute {
  readonly page: "notes";
  readonly open?: { readonly space: SpaceId; readonly note: string };
}

export type SettingsSection = "appearance" | "model" | "storage" | "about";

/** The Space a route is in, if any. */
export const spaceIn = (route: Route): SpaceId | null => ("space" in route ? route.space : null);

/** History of a Space (or of every Space, null): every day, every line. */
export const historyRoute = (space: SpaceId | null, day: string | null = null): HistoryRoute => ({
  page: "history",
  space,
  day,
  show: "all",
});

/**
 * Where the window goes from `route` when the Spaces `gone` names are gone: Home if its Space is one; null if it may
 * stay.
 */
export function recovered(route: Route, gone: (space: SpaceId) => boolean): Route | null {
  if (route.page === "notes") return route.open && gone(route.open.space) ? { page: "notes" } : null;
  const space = spaceIn(route);
  return space !== null && gone(space) ? { page: "home" } : null;
}

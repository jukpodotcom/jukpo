/**
 * Where the window is: the page (`Route`) and, on Settings, which section; and where it goes when
 * the Space its page is in is gone (deleted forever, archived, held for Undo, or taken by sync).
 *
 * Hides the rule of route recovery: a page in a Space that is gone is replaced by Home, never by an
 * error or a page of nothing; All notes, showing a note of a Space that is gone, stays and shows none.
 * (Where going into a Space lands is places.ts's.)
 *
 * What a caller may rely on: `recovered` is pure and says null when the route may stay as it is.
 */
import type { IdeaId, SpaceId } from "../ids";
import type { HistoryShow } from "../record/timeline";
import type { AreaView } from "../record/replay";

/**
 * History: one Space's (`space`), or every Space's (null), at one picked day or every day (`day` null), showing every
 * line, the answers or the changes. The filter is the route's, so an idea opened from a row comes back to History as it
 * was.
 */
export interface HistoryRoute {
  readonly page: "history";
  readonly space: SpaceId | null;
  readonly day: string | null;
  readonly show: HistoryShow;
}

/**
 * `area` names the area to unfold, Unsorted (`UNSORTED`) included: the one a Space shows for ideas that have none
 * (AreaView's id).
 */
export type Route =
  | { readonly page: "home" }
  | { readonly page: "space"; readonly space: SpaceId; readonly area?: AreaView["id"]; readonly idea?: IdeaId }
  /**
   * One idea, to study freely: see study.ts. `back` is History as it was left, when the idea was opened from one of its
   * rows.
   */
  | { readonly page: "idea"; readonly space: SpaceId; readonly idea: IdeaId; readonly back?: HistoryRoute }
  | HistoryRoute
  /** A sitting in one Space: see sittings.ts. */
  | { readonly page: "sitting"; readonly space: SpaceId }
  | { readonly page: "settings" }
  /** The Archive: the archived Spaces, each to unarchive or delete forever. */
  | { readonly page: "archive" }
  /**
   * All notes: every Space's notes in one place, and the one shown (`note` is the notebook's key: `SPACE_NOTEBOOK` or
   * an idea's id). Not a page in a Space: being here leaves no place in one, and asks no Space's lesson work.
   */
  | NotesRoute;

export interface NotesRoute {
  readonly page: "notes";
  readonly open?: { readonly space: SpaceId; readonly note: string };
}

/** The sections of the Settings page; the one last open is remembered while the window is. */
export type SettingsSection = "appearance" | "model" | "storage" | "about";

/** The Space a route is in, if any. */
export const spaceIn = (route: Route): SpaceId | null => ("space" in route ? route.space : null);

/** History of a Space (or of every Space, null) from its first day: every day, every line. */
export const historyRoute = (space: SpaceId | null, day: string | null = null): HistoryRoute => ({
  page: "history",
  space,
  day,
  show: "all",
});

/**
 * Where the window goes from `route` when the Spaces for which `gone` says true are gone: Home if its Space is one;
 * null if it may stay.
 */
export function recovered(route: Route, gone: (space: SpaceId) => boolean): Route | null {
  if (route.page === "notes") return route.open && gone(route.open.space) ? { page: "notes" } : null;
  const space = spaceIn(route);
  return space !== null && gone(space) ? { page: "home" } : null;
}

/**
 * Where the window is: the page (`Route`) and, on Settings, which section; and where it goes when
 * the Space its page is in is gone (deleted forever, archived, held for Undo, or taken by sync).
 *
 * Hides the rule of route recovery: a page in a Space that is gone is replaced by Home, never by an
 * error or a page of nothing. (At launch the place to land is reopen.ts's, which goes to the nearest
 * live part instead: there the learner has not yet seen anything to lose.)
 *
 * What a caller may rely on: `recovered` is pure and says null when the route may stay as it is.
 */
import type { AreaId, IdeaId, SpaceId } from "../ids";

/** `area` names the area to unfold: "unsorted" is the one a Space shows for ideas that have none (AreaView's id). */
export type Route =
  | { readonly page: "home" }
  | { readonly page: "space"; readonly space: SpaceId; readonly area?: AreaId | "unsorted"; readonly idea?: IdeaId }
  /** One idea, to study freely: see study.ts. */
  | { readonly page: "idea"; readonly space: SpaceId; readonly idea: IdeaId }
  /** A sitting in one Space: see sittings.ts. */
  | { readonly page: "sitting"; readonly space: SpaceId }
  | { readonly page: "settings" }
  /** The Archive: the archived Spaces, each to unarchive or delete forever. */
  | { readonly page: "archive" };

/** The sections of the Settings page; the one last open is remembered while the window is. */
export type SettingsSection = "appearance" | "model" | "storage" | "about";

/** The Space a route is in, if any. */
export const spaceIn = (route: Route): SpaceId | null => ("space" in route ? route.space : null);

/** Where the window goes from `route` when the Spaces for which `gone` says true are gone: Home if its Space is one; null if it may stay. */
export function recovered(route: Route, gone: (space: SpaceId) => boolean): Route | null {
  const space = spaceIn(route);
  return space !== null && gone(space) ? { page: "home" } : null;
}

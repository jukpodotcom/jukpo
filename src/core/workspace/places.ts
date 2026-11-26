/**
 * Where the learner was in each Space, for this session: the one memory of places inside Spaces.
 *
 * A Space's place is the page last shown in it: an idea's page and its step (a lesson card, or a
 * question not yet answered), a sitting under way, or the Space's own page. Going into a Space from
 * outside it (the sidebar, search, Home) returns to its place; going to the Space's page from inside
 * the Space (its breadcrumb, its name) is the Space's page, so that page is always one click away.
 *
 * Hides: what counts as a place (History, the Space's page and a finished sitting are the Space's
 * page, which needs nothing remembered; an idea's step survives the moment its session closes as the
 * page is left); that only a bare visit to a Space's page is an entry (a search result that names an
 * idea or area goes there, as asked); and where an entry lands when what it remembered is gone: the
 * Space's page.
 *
 * What a caller may rely on:
 * - nothing is kept on disk: a restart is a fresh session and every Space opens on its page (what
 *   is progress, not navigation, such as unsent answers and how far a lesson was read, is kept by
 *   its own owner);
 * - `entering` says null unless there is somewhere other than the Space's page to go;
 * - `landing` never names an idea the Space does not have;
 * - nothing here reads or writes the record: landing on a place asks and answers nothing.
 */
import type { IdeaId, QuestionId, SpaceId } from "../ids";
import type { Intent } from "../learning/sitting";
import { spaceIn, type Route } from "./route";

/** What an idea's page was showing: the lesson at its card, or one question. Anything else is the head. */
export type Step = { readonly kind: "card" } | { readonly kind: "question"; readonly question: QuestionId };

/** A place deeper than the Space's own page. */
export type Place =
  | { readonly kind: "idea"; readonly idea: IdeaId; readonly step: Step | null }
  | { readonly kind: "sitting"; readonly intent: Intent };

/** What the idea session shows: only what decides a step. */
export interface Showing {
  readonly idea: IdeaId;
  readonly step: { readonly kind: string; readonly ask?: { readonly stage: string; readonly question: { readonly id: QuestionId } } | null };
}

/** What the sitting shows: what it was started for (Learn, Review or Both), and whether it has come to its close. */
export interface SittingShowing {
  readonly intent: Intent;
  readonly step: { readonly kind: string };
}

/**
 * The step an idea's page is at, as far as it can be returned to: a lesson card, or a question not
 * yet answered. A question that was answered, the head, the opener, a round's end, "I already know
 * this" and the rest open at the head.
 */
export function stepOf(step: Showing["step"] | null): Step | null {
  if (!step) return null;
  const asking = step.ask && step.ask.stage === "asking" ? step.ask.question.id : null;
  // A card's own quick check is the card's: the lesson goes on from the card, which shows its check.
  if (step.kind === "card") return { kind: "card" };
  if ((step.kind === "practice" || step.kind === "explain") && asking) return { kind: "question", question: asking };
  return null;
}

/** Where entering a Space goes: a page, and on an idea's page the step to return to; or a sitting to start again. */
export type Landing =
  | { readonly kind: "go"; readonly route: Route; readonly step: Step | null }
  | { readonly kind: "sitting"; readonly space: SpaceId; readonly intent: Intent };

/** Where a place in `space` lands, given whether the Space still has an idea. An idea that is gone (removed, split, merged) is the Space's page. */
export function landing(space: SpaceId, place: Place, has: (idea: IdeaId) => boolean): Landing {
  if (place.kind === "sitting") return { kind: "sitting", space, intent: place.intent };
  if (!has(place.idea)) return { kind: "go", route: { page: "space", space }, step: null };
  return { kind: "go", route: { page: "idea", space, idea: place.idea }, step: place.step };
}

export interface Places {
  /** The page now shown, with what the idea session and the sitting show: its Space's place from now on. */
  keep(route: Route, showing: Showing | null, sitting: SittingShowing | null): void;
  /** The place going to `route` from `from` returns to, or null when the route is gone to as it is. */
  entering(route: Route, from: Route): Place | null;
}

export function createPlaces(): Places {
  const places = new Map<SpaceId, Place>();
  return {
    keep(route, showing, sitting) {
      const space = spaceIn(route);
      if (space === null) return;
      const was = places.get(space);
      if (route.page === "idea") {
        // Between sessions (the page being left, or one not yet open) the step is the one it was at.
        const here = showing?.idea === route.idea ? showing : null;
        const before = was?.kind === "idea" && was.idea === route.idea ? was.step : null;
        places.set(space, { kind: "idea", idea: route.idea, step: here ? stepOf(here.step) : before });
      } else if (route.page === "sitting") {
        // No sitting on its page: it ended as the page is left, and the place stays what it was.
        if (!sitting) return;
        if (sitting.step.kind === "close") places.delete(space);
        else places.set(space, { kind: "sitting", intent: sitting.intent });
      } else places.delete(space);
    },
    entering(route, from) {
      if (route.page !== "space" || route.area !== undefined || route.idea !== undefined) return null;
      if (spaceIn(from) === route.space) return null;
      return places.get(route.space) ?? null;
    },
  };
}

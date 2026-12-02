/**
 * Where the learner was in each Space, for this session: the one memory of places inside Spaces. A place is an idea's
 * page and step, or a sitting under way; going into a Space from outside it returns there, while going to its page
 * from inside it is always one click away. Hides what counts as a place (a finished sitting and History are the
 * Space's page), that only a bare visit to a Space's page is an entry, and that a remembered place that is gone lands
 * on the Space's page. Callers may rely on:
 * - nothing is kept on disk, so a restart opens every Space on its page;
 * - `entering` says null unless there is somewhere other than the Space's page to go;
 * - `landing` never names an idea the Space does not have, and nothing here reads or writes the record.
 */
import type { IdeaId, QuestionId, SpaceId } from "../ids";
import type { Intent } from "../learning/sitting";
import { spaceIn, type Route } from "./route";

/** What an idea's page was showing: the lesson at its card, or one question. */
type Step = { readonly kind: "card" } | { readonly kind: "question"; readonly question: QuestionId };

/** A place deeper than the Space's own page. */
export type Place =
  | { readonly kind: "idea"; readonly idea: IdeaId; readonly step: Step | null }
  | { readonly kind: "sitting"; readonly intent: Intent };

export interface Showing {
  readonly idea: IdeaId;
  readonly step: {
    readonly kind: string;
    readonly ask?: { readonly stage: string; readonly question: { readonly id: QuestionId } } | null;
  };
}

interface SittingShowing {
  readonly intent: Intent;
  readonly step: { readonly kind: string };
}

/**
 * The step an idea's page is at, as far as it can be returned to: a lesson card, or a question not yet answered.
 * Anything else opens at the head.
 */
export function stepOf(step: Showing["step"] | null): Step | null {
  if (!step) return null;
  const asking = step.ask && step.ask.stage === "asking" ? step.ask.question.id : null;
  if (step.kind === "card") return { kind: "card" };
  if ((step.kind === "practice" || step.kind === "explain") && asking) return { kind: "question", question: asking };
  return null;
}

type Landing =
  | { readonly kind: "go"; readonly route: Route; readonly step: Step | null }
  | { readonly kind: "sitting"; readonly space: SpaceId; readonly intent: Intent };

/**
 * Where a place in `space` lands, given whether the Space still has the idea; one that is gone lands on the Space's
 * page.
 */
export function landing(space: SpaceId, place: Place, has: (idea: IdeaId) => boolean): Landing {
  if (place.kind === "sitting") return { kind: "sitting", space, intent: place.intent };
  if (!has(place.idea)) return { kind: "go", route: { page: "space", space }, step: null };
  return { kind: "go", route: { page: "idea", space, idea: place.idea }, step: place.step };
}

interface Places {
  /** The page now shown becomes its Space's place from now on. */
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
        // Between sessions the step stays as it was.
        const here = showing?.idea === route.idea ? showing : null;
        const before = was?.kind === "idea" && was.idea === route.idea ? was.step : null;
        places.set(space, { kind: "idea", idea: route.idea, step: here ? stepOf(here.step) : before });
      } else if (route.page === "sitting") {
        // The sitting ended as its page was left: the place stays what it was.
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

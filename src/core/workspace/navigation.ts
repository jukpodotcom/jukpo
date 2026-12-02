/**
 * Moving the window: every change of `snapshot().route` the learner makes, and the sessions a page is (an idea's page
 * is its study session, a sitting's page its sitting, and leaving a page ends its session). Hides:
 * - where the learner was in each Space (places.ts): going into a Space returns there if the idea is still in it;
 * - the move count: a move that waits (a Space read first, a sitting begun) lands only if the learner has not moved
 *   since, so a later move always wins, and the window stays where it is meanwhile;
 * - that every move unfolds the shown Space's folder and ends renaming in place.
 * No method throws; the route is published before `moved` runs, and `moved` runs for every route change, `recovered`
 * (sync moving the route off a gone Space) included.
 */
import type { IdeaId, SpaceId } from "../ids";
import type { LearningRecord } from "../record/record";
import { ideaIn } from "../record/replay";
import type { SearchTarget } from "../spaces/search";
import type { SpaceWorkApi } from "../spaces/spaces";
import type { BeginOptions, Sittings } from "../study/sittings";
import type { Study } from "../study/study";
import { createPlaces, landing, type Place } from "./places";
import { spaceIn, type Route, type SettingsSection } from "./route";
import type { SidebarKeeper } from "./sidebar";
import type { WindowState } from "./state";

export interface Navigation {
  /** Where the learner asked to go; into a Space from outside it, this returns to where they were in it. */
  go(route: Route): void;
  /** Goes to what a search result is, and unfolds its Space's folder; a note opens on All notes. */
  open(target: SearchTarget): void;
  /** "Start the recall" on a due note: the idea's page, at practice. */
  recall(space: SpaceId, idea: IdeaId): Promise<void>;
  /**
   * Start: begins a visit for `options.intent` in `options.space`, else the best Space for it, and goes there once it
   * is under way; a notice if nothing is there to do.
   */
  startSitting(options: BeginOptions): Promise<void>;
  setSettingsSection(section: SettingsSection): void;
}

export interface Navigator {
  readonly navigation: Navigation;
  /**
   * The New space form and areas being opened (spaces.ts), with the landing: a learner still on the page lands on the
   * new Space.
   */
  readonly work: SpaceWorkApi;
  /** Sync took the route's Space away and the route moved off it: the sessions on it end. */
  recovered(from: Route): void;
}

export interface NavigationDeps {
  readonly state: WindowState;
  readonly record: () => LearningRecord | null;
  readonly sidebar: Pick<SidebarKeeper, "reveal">;
  readonly work: SpaceWorkApi;
  readonly study: Study;
  readonly sittings: Sittings;
  /** Runs once the route is published; `from` is where it was. */
  readonly moved: (from: Route) => void;
}

export function createNavigation({ state, record, sidebar, work, study, sittings, moved }: NavigationDeps): Navigator {
  const route = () => state.snapshot().route;
  const places = createPlaces();
  const keepPlace = (): void => places.keep(route(), study.state(), sittings.state());
  study.subscribe(keepPlace);
  sittings.subscribe(keepPlace);
  /** Every move, counted, so a move that waits lands only if the learner has not gone elsewhere meanwhile. */
  let moves = 0;
  let opening: Promise<void> = Promise.resolve();
  /**
   * The request the New space page is making, and the move at which the learner was last on the page showing it. A
   * fresh page is not that request's, so it drops it. Null: none.
   */
  let newSpaceRequest: { at: number } | null = null;

  async function enter(space: SpaceId, place: Place): Promise<void> {
    const move = moves;
    const still = () => moves === move;
    // A Space that cannot be read falls back as if it were gone.
    const r = record();
    const st =
      place.kind === "idea" && r
        ? await r
            .space(space)
            .state()
            .catch(() => null)
        : null;
    if (!still()) return;
    const on = { page: "space", space } as const;
    const to = landing(space, place, (idea) => (st && st.status === "live" ? ideaIn(st, idea) !== undefined : false));
    if (to.kind === "sitting") {
      // The sitting is let go at once if the learner moved meanwhile.
      const started = await sittings.begin({ space, intent: to.intent }, (at) =>
        still() ? visit({ page: "sitting", space: at }) : void sittings.leave(),
      );
      if (still() && !(started && sittings.state())) visit(on);
      return;
    }
    visit(to.route);
    if (!to.step) return;
    const here = moves;
    await opening;
    if (moves !== here) return;
    const shown =
      to.step.kind === "card" ? (await study.lesson.continue(), true) : await study.practice.resume(to.step.question);
    if (!shown && moves === here) visit(on);
  }

  function go(to: Route): void {
    const place = places.entering(to, route());
    if (place && to.page === "space") {
      moves++;
      void enter(to.space, place);
    } else visit(to);
  }

  function visit(to: Route): void {
    const from = route();
    moves++;
    // Going anywhere leaves the New space page; a sketch under way goes on.
    if (work.state().newSpace.open) work.closeNewSpace();
    // A Space without a big picture is given one, once, without the learner waiting.
    if (to.page === "space") void work.prepareOverview(to.space);
    // A sitting drives the idea session itself.
    if (to.page !== "sitting" && sittings.state()) void sittings.leave();
    // `study.open` never rejects; the catch only keeps `opening` from throwing.
    if (to.page === "idea") opening = study.open(to.space, to.idea).catch(() => undefined);
    else if (to.page !== "sitting" && study.state()) void study.leave();
    sidebar.reveal(spaceIn(to), { route: to, editing: null });
    moved(from);
    keepPlace();
  }

  /**
   * A learner still on the New space page lands on the new Space; one who went elsewhere finds it in the sidebar. A
   * move made meanwhile, or a fresh page, wins.
   */
  async function landed(make: () => Promise<{ id: SpaceId; here: boolean } | null>) {
    if (work.state().newSpace.stage === "sketch") return make();
    const mine = { at: moves };
    newSpaceRequest = mine;
    const made = await make();
    const stays = newSpaceRequest === mine && moves === mine.at;
    if (newSpaceRequest === mine) newSpaceRequest = null;
    if (made?.here && stays) go({ page: "space", space: made.id });
    return made;
  }

  return {
    navigation: {
      go,
      open(target) {
        if (target.note !== undefined) {
          sidebar.reveal(target.space);
          go({ page: "notes", open: { space: target.space, note: target.note } });
          return;
        }
        go({
          page: "space",
          space: target.space,
          ...(target.area ? { area: target.area } : {}),
          ...(target.idea ? { idea: target.idea } : {}),
        });
      },
      async recall(space, idea) {
        visit({ page: "idea", space, idea });
        const here = moves;
        await opening;
        if (moves === here) await study.practice.start();
      },
      async startSitting(options) {
        state.set({ notice: null });
        const started = await sittings.begin(options, (space) => go({ page: "sitting", space }));
        if (!started) state.set({ notice: "Nothing is ready to study yet. Open an idea to begin." });
      },
      setSettingsSection: (settingsSection) => state.set({ settingsSection }),
    },
    work: {
      ...work,
      openNewSpace() {
        const stage = work.state().newSpace.stage;
        work.openNewSpace();
        if (newSpaceRequest && (stage === "sketch" || stage === "ask")) newSpaceRequest.at = moves;
        else newSpaceRequest = null;
      },
      startNewSpace: () => landed(() => work.startNewSpace()),
      answerQuestion: (answer) => landed(() => work.answerQuestion(answer)),
    },
    recovered(from) {
      moved(from);
      if (sittings.state()) void sittings.leave();
      if (study.state()) void study.leave();
    },
  };
}

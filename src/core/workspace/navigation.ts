/**
 * Moving the window: where the learner asked to go, and what going there opens and ends.
 *
 * Owns: every change of `snapshot().route` the learner makes (`go`, a search result, a due note's recall, Start, a new
 * Space landed on), and the sessions a page is: an idea's page opens its study session and leaving it ends it; a
 * sitting's page is its sitting, and leaving it lets the sitting go; the New space page closes when the learner goes
 * anywhere else. Hides:
 * - where the learner was in each Space (places.ts): going into a Space from outside it returns there, once it is known
 *   that the idea is still in the Space; its page when it is not, or when the question it was on is gone or answered;
 * - the move count: a move that waits (into a Space read first, a sitting begun, a lesson resumed, a new Space saved)
 *   lands only if the learner has not moved since; a later move always wins;
 * - that the window stays where it is while such a move waits;
 * - that the folder of the Space shown is unfolded, and renaming in place ends, with every move.
 * A caller may rely on: no method throws; the route is published before `moved` runs, and `moved` runs for every route
 * change (sync moving the route off a Space that is gone included: `recovered`).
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
  /** Where the learner asked to go; going into a Space from outside it returns to where they were in it (places.ts). */
  go(route: Route): void;
  /** Goes to what a search result is, and unfolds its Space's folder; a note opens on All notes. */
  open(target: SearchTarget): void;
  /** "Start the recall" on a due note: the idea's page, at practice (its key points that are ready come first). */
  recall(space: SpaceId, idea: IdeaId): Promise<void>;
  /**
   * Start: begins a visit for `options.intent` (Both if not said), in `options.space`, else the Space that intent is
   * best served in, and goes to it as soon as it is under way; a notice if nothing is there to do.
   */
  startSitting(options: BeginOptions): Promise<void>;
  setSettingsSection(section: SettingsSection): void;
}

/** Moving the window, and what the rest of the workspace asks of it. */
export interface Navigator {
  readonly navigation: Navigation;
  /**
   * The New space form and areas being opened (spaces.ts), with the landing: a learner still on the page lands on the
   * new Space.
   */
  readonly work: SpaceWorkApi;
  /**
   * Sync took the route's Space away and the route moved off it (route.ts, published by listing.ts): the sessions on it
   * end.
   */
  recovered(from: Route): void;
}

export interface NavigationDeps {
  readonly state: WindowState;
  readonly record: () => LearningRecord | null;
  readonly sidebar: Pick<SidebarKeeper, "reveal">;
  readonly work: SpaceWorkApi;
  readonly study: Study;
  readonly sittings: Sittings;
  /** Whatever moved the window, once the route is published; `from` is where it was. */
  readonly moved: (from: Route) => void;
}

export function createNavigation({ state, record, sidebar, work, study, sittings, moved }: NavigationDeps): Navigator {
  const route = () => state.snapshot().route;
  // Kept as the page, the idea session and the sitting change, for this session only.
  const places = createPlaces();
  const keepPlace = (): void => places.keep(route(), study.state(), sittings.state());
  study.subscribe(keepPlace);
  sittings.subscribe(keepPlace);
  /**
   * Every move, counted: going into a Space lands on its place only if the learner has not gone elsewhere meanwhile.
   */
  let moves = 0;
  /** The idea session being opened by the last visit, for an entry that goes on from it. */
  let opening: Promise<void> = Promise.resolve();
  /**
   * The request the New space page is making, and the move at which the learner was last on the page showing it: when
   * they asked, or came back to its sketch or question. A fresh page (any other opening) is not that request's, so it
   * drops it. Null: none.
   */
  let newSpaceRequest: { at: number } | null = null;

  /**
   * Going into a Space that has a place: there, once it is known that the idea is still in the Space; its page when it
   * is not, or when the question it was on is gone or answered, or nothing is left to sit. The window stays where it is
   * meanwhile.
   */
  async function enter(space: SpaceId, place: Place): Promise<void> {
    const move = moves;
    const still = () => moves === move;
    // A Space that cannot be read has no idea to keep a place in: the route falls back as if it were gone.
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
      // As Start does, but not taken to the sitting's page after the learner moved: then it is let go at once.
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

  /** Shows `to`, as it is. */
  function visit(to: Route): void {
    const from = route();
    moves++;
    // The New space page is a place: going anywhere (even to the Home it was opened from) leaves it; a sketch under way
    // goes on.
    if (work.state().newSpace.open) work.closeNewSpace();
    // A Space made before it had a big picture (or whose model was away, or whose first try failed) is given one, once,
    // without the learner waiting: prepared ahead, since opening the page asks for nothing.
    if (to.page === "space") void work.prepareOverview(to.space);
    // A sitting is a session too, and drives the idea session itself: leaving its page ends it (and what it had open).
    if (to.page !== "sitting" && sittings.state()) void sittings.leave();
    // An idea's page is a session: opened on entering it and ended on leaving it.
    // Never rejects (an intent's failure is the session's `error`); the catch only keeps `opening` from throwing.
    if (to.page === "idea") opening = study.open(to.space, to.idea).catch(() => undefined);
    else if (to.page !== "sitting" && study.state()) void study.leave();
    sidebar.reveal(spaceIn(to), { route: to, editing: null });
    // A reply belongs to the idea it was asked about: it goes on, and is on screen again when the learner is back on
    // that idea.
    moved(from);
    keepPlace();
  }

  /**
   * A learner still on the New space page lands on the new Space; one who went elsewhere finds it in the sidebar. Asked
   * now, as the Space is ready: the page was shown when it was saved (`here`), it is still this request's page, and the
   * learner has not moved since they were last on it, so a move made while it was being saved or listed (or one still
   * being made, into a Space read first), or a fresh page opened meanwhile, wins.
   */
  async function landed(make: () => Promise<{ id: SpaceId; here: boolean } | null>) {
    // A page already sketching refuses a second request: the one under way keeps its landing.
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
          // Shown on All notes (which shows it as the learner's choice); its Space's folder unfolds as for any result.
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
      // The sitting's page opens as soon as the sitting is under way: its first step (a lesson being written, say) is
      // waited for there.
      async startSitting(options) {
        state.set({ notice: null });
        const started = await sittings.begin(options, (space) => go({ page: "sitting", space }));
        if (!started) state.set({ notice: "Nothing is ready to study yet. Open an idea to begin." });
      },
      setSettingsSection: (settingsSection) => state.set({ settingsSection }),
    },
    work: {
      ...work,
      // The New space page opened: back on the request under way (its sketch or question), or a fresh page that is no
      // request's.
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

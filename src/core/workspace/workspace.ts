/**
 * The workspace/ folder owns the one store the window draws (this module, which
 * wires the rest), its published snapshot (state), the record's reading the
 * window shows and reading it again (listing), the device files the window
 * remembers (device-writes), the sidebar as the window keeps it (sidebar), the
 * Archive and its Undo (archive), moving the window and the sessions a page is
 * (navigation), what each page and the search read (pages), the notes panel,
 * notebooks and exports (notes), the route and where it goes when its Space is gone (route),
 * where the learner was in each Space this session (places), and where the
 * window finds itself again at launch (reopen). The window always starts on
 * Home.
 *
 * The workspace: what the window shows and every change the learner can make
 * to it, as one store the UI subscribes to. The core is the source of truth;
 * the UI keeps no copy of it.
 *
 * How state flows: a person does something in the window; the UI calls one
 * intent on the object that owns it (`navigation.go`, `sidebar.drop`, `archive.undo`…);
 * the intent changes the record or the device folder through the port; the
 * workspace replaces its snapshot with a new object and tells its subscribers;
 * the UI reads `snapshot()` (React: `useSyncExternalStore`) and draws it. There
 * is no second place state lives, so a screen cannot disagree with the record.
 *
 * Hides:
 * - the order of the sidebar: the sort and the folders (sidebar/), applied once
 *   in `snapshot().rows`, with a closed folder's Spaces left out;
 * - persistence: the sidebar and the appearance are written to the device
 *   folder after each change (device-writes);
 * - that the record may not open (a folder chosen for it is missing): the
 *   sidebar and Settings still work, so the learner can choose another folder;
 * - the Space list's freshness: `refresh()` reads the record again (for another
 *   device's changes arriving by sync), and each read tells the owners of what
 *   follows from it, one verb each: what this device keeps for an erased Space,
 *   for those the record says may be forgotten (sidebar/folders, and the files
 *   of notes/notes-device, grading/draft and the record's kept-aside lines,
 *   forgotten once each by device/forget-once and never waited for before the
 *   list is shown), a Space stranded by an erasure
 *   (record/stranded), the drafts, page state and notebook of a Space gone
 *   (spaces, study/lessons, spaces/space-view, notes/notebooks), the lesson work
 *   a changed record may owe (study/lesson-work) and where the route goes (route).
 *   The record is read once per refresh (`LearningRecord.read`): that reading is
 *   kept, with the Space list it made, and Home, a Space's page, search and
 *   Start's offer are drawn from it, so each Space's logs are read once however
 *   many of them the window draws; a new reading replaces it, never a guess
 *   that it is stale;
 *
 * - archiving a Space, with its time to undo it (archive.ts); one another
 *   device deleted forever is erased here when the record is read again
 *   (carrying out that choice), and this device's sidebar and notes state for it
 *   are forgotten.
 *
 * What a caller may rely on: no method throws; a failure is `snapshot().notice`
 * and the change is not shown as made. A selected Space that is deleted, or
 * that sync takes away, is replaced by Home (route.ts).
 */
import { createDrafting } from "../drafting";
import { createSpaceViews, type SpaceViews } from "../spaces/space-view";
import { createNotesDevice, DEFAULT_NOTES } from "../notes/notes-device";
import { cardsKey, setShown, showCards, tutorKey } from "../notes/reads";
import { createModels, type Models } from "../models/models";
import { TASKS } from "../tasks";
import { forgetSpaceDrafts } from "../grading";
import { forgetOnce, removeAll } from "../device/forget-once";
import { DEFAULT_RULES, parseRules, type Rules } from "../learning/rules";
import { DEVICE_FILES } from "../device/device-files";
import { createSpaceWork, type SpaceWorkApi } from "../spaces/spaces";
import { createLessonWork } from "../study/lesson-work";
import { createLessons, type Lessons } from "../study/lessons";
import { createTeaching } from "../teaching";
import { createGrader } from "../study/grader";
import { createSplits, type SplitsApi } from "../spaces/splits";
import { createStudy, type Study } from "../study/study";
import { createSittings, type Sittings } from "../study/sittings";
import { createTutor, readContext, type Tutor } from "../tutor";
import type { BridgeChange, SpaceChange } from "../types";
import { parseAppearance, serializeAppearance, type Appearance } from "../device/appearance";
import type { BridgeId, IdeaId, SpaceId } from "../ids";
import { learnerMessage } from "../learner-message";
import type { SpaceEntry } from "../record/record";
import { spaceIn } from "./route";
import { orderSpaces } from "../sidebar/order";
import { DEFAULT_SIDEBAR, parseSidebar, rows } from "../sidebar/store";
import type { Port } from "../port";
import { archivedOf, createArchive, type Archive } from "./archive";
import { createDeviceWrites } from "./device-writes";
import { createNotes, type WindowNotes } from "./notes";
import { createPages, type Pages } from "./pages";
import { createNavigation, type Navigation } from "./navigation";
import { createSidebar, type SidebarEdits } from "./sidebar";
import { createListing, type Shown } from "./listing";
import { createWindowState, type Parts, type Snapshot } from "./state";

export interface Workspace {
  snapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  /** Opens the record and reads the device folder; resolves when the first snapshot is ready. */
  start(): Promise<void>;
  refresh(): Promise<void>;

  /** Going somewhere (a page, a search result, a due note's recall, Start) and what that opens and ends: see navigation.ts. */
  readonly navigation: Navigation;

  /** The New space dialog, and opening areas: see spaces.ts. Making a Space from the dialog goes to its page. */
  readonly work: SpaceWorkApi;
  /** Lessons and question banks being written, ahead and on demand: see lessons.ts. */
  readonly lessons: Lessons;
  /** Offers of splits and merges, their proposals and what happens on yes: see splits.ts. Nothing is written without `accept`. */
  readonly splits: SplitsApi;
  /** The idea being studied, if an idea's page is open: see study.ts. */
  readonly study: Study;
  /** The sitting under way, if there is one: see sittings.ts. */
  readonly sittings: Sittings;
  /** "Explain it simpler" and "Ask anything" on the idea being studied: see tutor/index.ts. */
  readonly tutor: Tutor;
  /** What each page, and the search, reads of the record: see pages.ts. */
  readonly pages: Pages;
  /** The notes panel, each Space's notebook, exporting notes and the rule for a read to count: see notes.ts. */
  readonly notes: WindowNotes;
  /** How each Space's page was left: folded areas and "Revisits only" (kept on this device), scroll, graph and camera (kept while the window lives). */
  readonly spaceViews: SpaceViews;
  /** The learner keeps or dismisses a bridge (or changes its sentence). */
  setBridge(bridge: BridgeId, change: BridgeChange): Promise<void>;
  /** Changes a Space's icon and colour (names from style.ts). */
  setStyle(id: SpaceId, style: Pick<SpaceChange, "icon" | "colour">): Promise<void>;
  renameSpace(id: SpaceId, title: string): Promise<void>;
  /** Archiving a Space (undoably), unarchiving it, and Delete forever: see archive.ts. */
  readonly archive: Archive;
  /** The sidebar's folders, sort, width and renaming in place: see sidebar.ts. */
  readonly sidebar: SidebarEdits;
  setAppearance(change: Partial<Appearance>): void;
  dismissNotice(): void;
  dismissMoveNotice(): void;
}


const APPEARANCE = DEVICE_FILES.appearance;

/** `models` is shared with Settings, so both see the same task settings and a refusal is heard where Settings listens. */
export function createWorkspace(port: Port, models: Models = createModels(port.models, TASKS, port.device)): Workspace {
  const win = createWindowState(
    { status: "loading", problem: null, readOnly: false, pendingArchive: null, sidebar: DEFAULT_SIDEBAR, appearance: parseAppearance(null), route: { page: "home" }, settingsSection: "appearance", editing: null, notesOpen: DEFAULT_NOTES.panelOpen, notesWidth: DEFAULT_NOTES.panelWidth, notesPageHint: !DEFAULT_NOTES.pageHintDismissed, moveNotice: null, revision: 0, notice: null },
    (parts) => build(parts, listing.entries()),
  );
  const writes = createDeviceWrites(port.device, (e) => win.fail(e));
  const sidebar = createSidebar(win, writes, port.random);
  const listing = createListing({
    port,
    state: win,
    hidden: (id) => archiving.hidden(id),
    publish: (forgettable, change) => sidebar.forget(forgettable, change),
    swept(forgettable) {
      // Unsaved notes are rescued, not forgotten (notebooks.ts: a Space erased here took them with it already).
      void notebooks.rescueStashes(forgettable);
      void forgetLeftovers(forgettable);
    },
    shown: follow,
  });
  let rules: Rules = DEFAULT_RULES;
  const lessons = createLessons({
    modelWork: models.work, teaching: createTeaching(models.asking), record: () => listing.record(), rules: () => rules, now: () => port.clock.now(), changed: () => listing.read(),
    // A lesson cache that cannot be read starts empty: what it kept is only a guess at what to prepare.
    memory: { read: () => port.device.readText(DEVICE_FILES.lessons).catch(() => null), write: (text) => port.device.writeText(DEVICE_FILES.lessons, text) },
  });
  // When lesson work is asked for outside an idea's session: a Space opened, the record changed, the start, an area written, a split.
  const lessonWork = createLessonWork(lessons);
  // What this device keeps for an erased Space, each owner's files, forgotten once each per session; a failure is said once.
  const forgetLeftovers = forgetOnce(
    (gone) => {
      const record = listing.record();
      return record ? removeAll([notesDevice.forgetSpaces(gone), forgetSpaceDrafts(port.device, gone), record.forgetKeptAside(gone)]) : Promise.resolve();
    },
    (e) => win.fail(e),
  );
  const grader = createGrader({ record: () => listing.record(), models: models.asking, rules: () => rules, shown: () => spaceIn(win.snapshot().route) });
  const drafting = createDrafting(models.asking);
  const splits = createSplits({
    drafting,
    record: () => listing.record(),
    device: port.device,
    now: () => port.clock.now(),
    utcOffset: (at) => port.clock.utcOffset(at),
    changed: () => listing.read(),
    regenerate: (space, ideas) => lessonWork.ideasChanged(space, ideas),
    // A Space split may put its new Spaces in a folder named for the old one.
    folder: (name, spaces) => sidebar.gather(name, spaces),
  });
  const spaceWork = createSpaceWork({ modelSettings: models.settings, modelWork: models.work, drafting, random: port.random, record: () => listing.record(), changed: () => listing.read(), areaWritten: (space, area) => lessonWork.areaWritten(space, area), shown: () => spaceIn(win.snapshot().route) });
  // The model's reading of an answer is an event like any other: the screens read the record again when a batch is over.
  grader.subscribe(() => {
    // A read that fails leaves the screens as they were; the next change reads again.
    if (!grader.state().grading) void listing.read().catch(() => undefined);
  });
  const tutor = createTutor(models.asking, async (space, idea) => {
    const record = listing.record();
    return record ? readContext(record.space(space), idea) : null;
  }, () => port.clock.now());
  const study = createStudy({
    record: () => listing.record(), rules: () => rules, now: () => port.clock.now(), random: port.random, device: port.device, lessons, splits: { propose: (s, o) => splits.propose(s, o), busy: () => { const phase = splits.state().proposal?.phase; return phase === "drafting" || phase === "writing"; } },
    grading: grader,
    reads: {
      show(idea, ready) {
        const { seen, hint } = showCards(notesDevice.get(), idea, ready, port.clock.now());
        notesDevice.update(() => seen);
        return hint;
      },
      hide: (idea) => notesDevice.update((d) => ({ ...d, reads: setShown(d.reads, cardsKey(idea), false, port.clock.now()) })),
      recent: (space, idea) => notes.recentRead(space, idea),
    },
    noteStarted: (space) => void notebooks.refresh(space),
    changed: () => listing.read(),
  });
  const sittings = createSittings({
    record: () => listing.record(), reading: () => listing.reading(), rules: () => listing.record()?.rules ?? DEFAULT_RULES, now: () => port.clock.now(), utcOffset: (at) => port.clock.utcOffset(at), random: port.random, device: port.device, study,
    ensureOverview: (space) => spaceWork.ensureOverview(space),
    grading: grader,
  });
  const archiving = createArchive({
    state: win,
    listing,
    rules: () => rules,
    go: (route) => navigator.navigation.go(route),
    forgetDrafts,
    async erased(going) {
      await notebooks.discard(going);
      await forgetErased(going);
    },
  });
  const notesDevice = createNotesDevice(port.device, () => port.clock.now(), (e) => win.set({ notice: learnerMessage(e) }), () => rules.notesMinutes * 60_000);
  const { notes, notebooks } = createNotes({
    port,
    state: win,
    listing,
    device: notesDevice,
    rules: () => rules,
    readsChanged: () => void study.retag(),
    allNotes: () => pageReads.allNotes(),
  });
  const spaceViews = createSpaceViews(notesDevice);
  // A tutor's reply on screen is the idea's material on screen: read until it goes (and kept current by each beat), like the lesson's cards.
  // A reply asked for finishes and is kept when the learner leaves its idea's page (they find it there when they come back), so it is
  // on screen only while that page is, and only while its session offers the tutor (`IdeaSession.tutor`, what the page draws it by:
  // Explain it, for one, hides it).
  let tutorShown: IdeaId | null = null;
  const tutorRead = (idea: IdeaId, shown: boolean) => notesDevice.update((d) => ({ ...d, reads: setShown(d.reads, tutorKey(idea), shown, port.clock.now()) }));
  const showTutor = () => {
    const reply = tutor.state();
    const route = win.snapshot().route;
    const session = study.state();
    const idea = reply && reply.text !== "" && route.page === "idea" && route.idea === reply.idea && session?.idea === reply.idea && session.tutor ? reply.idea : null;
    if (idea === tutorShown) return;
    if (tutorShown) tutorRead(tutorShown, false);
    tutorShown = idea;
    if (idea) tutorRead(idea, true);
    void study.retag();
  };
  tutor.subscribe(showTutor);
  study.subscribe(showTutor);
  const navigator = createNavigation({
    state: win,
    record: () => listing.record(),
    sidebar,
    work: spaceWork,
    study,
    sittings,
    // The lesson work learns which Space is now on screen, and which was, and a tutor's reply off screen stops being read.
    moved(from) {
      lessonWork.opened(spaceIn(win.snapshot().route), spaceIn(from));
      showTutor();
    },
  });
  const pageReads = createPages({ clock: port.clock, state: win, listing, archiving, offers: (state) => splits.offers(state), recent: (space, idea) => notes.recentRead(space, idea) !== null });
  let starting: Promise<void> | null = null;

  /** The rest of the snapshot for these parts: the Spaces sorted, the rows drawn, the Archive listed. */
  function build(parts: Parts, entries: readonly SpaceEntry[]): Pick<Snapshot, "spaces" | "rows" | "archive"> {
    const spaces = orderSpaces(archiving.shown(entries, parts.pendingArchive), parts.sidebar.sort);
    return { spaces, rows: rows(spaces, parts.sidebar), archive: archivedOf(entries, port.clock.now()) };
  }

  /** What a reading shown changed, told to those who keep something per Space or per route. */
  function follow({ gone, live, changed, from, recovered }: Shown): void {
    // A Space that sync took away (or another window deleted) takes with it its drafts, what its page remembered, and its notebook.
    for (const id of gone) forgetDrafts(id);
    spaceViews.keepSpaces([...live]);
    notebooks.keepSpaces(live);
    // The record changed (by sync, or here): the Space that was on screen may owe lesson work (a report from another device, say).
    if (changed) {
      const on = spaceIn(from);
      if (on) lessonWork.recordChanged(on);
      void study.recordChanged();
    }
    if (recovered) navigator.recovered(from);
  }

  /**
   * What this device keeps for Spaces erased here (their folder entries, kept-aside lines, unsaved notes, unsent answers), given
   * only the Spaces the record says may be forgotten. Never rejects: a failure is a notice, once per Space.
   */
  function forgetErased(gone: ReadonlySet<SpaceId>): Promise<void> {
    sidebar.forget(gone);
    return forgetLeftovers(gone);
  }

  /** A Space that is going, or gone: the drafts under way in it end, so nothing they were doing is written to it. */
  function forgetDrafts(id: SpaceId): void {
    spaceWork.forgetSpace(id);
    lessons.forgetSpace(id);
  }

  /** Starts once: a second call (a remounted window) waits for the first. */
  async function begin(): Promise<void> {
    // A sidebar, appearance or rules file that cannot be read is the default: nothing the learner wrote is lost by showing it.
    const stored = parseSidebar(await port.device.readText(DEVICE_FILES.sidebar).catch(() => null));
    const appearance = parseAppearance(await port.device.readText(APPEARANCE).catch(() => null));
    // The rules come first: the device's reads are kept for the window they name.
    rules = parseRules(await port.device.readText(DEVICE_FILES.rules).catch(() => null));
    await notesDevice.load();
    win.set({ sidebar: stored, appearance, notesOpen: notesDevice.get().panelOpen, notesWidth: notesDevice.get().panelWidth, notesPageHint: !notesDevice.get().pageHintDismissed });
    // Reading it is optional: a shell that cannot say changes nothing.
    const moveNotice = await port.shell.storage().then((s) => s.notice, () => null);
    win.set({ moveNotice });
    await splits.load();
    try {
      const record = await listing.open();
      win.set({ readOnly: record.readOnly });
      // Typed answers an earlier run left waiting for the model's reading.
      void grader.flush();
      await listing.read();
    } catch (e) {
      win.set({ status: "failed", problem: learnerMessage(e) });
    }
  }

  // The window asks before it goes: what was typed is saved first, and a delete still undoable is written.
  port.window.beforeClose(async () => {
    await Promise.all([notebooks.flush(), archiving.archive.commit()]);
    await writes.settled();
  });

  return {
    snapshot: win.snapshot,
    subscribe: win.subscribe,

    start() {
      starting ??= begin();
      return starting;
    },
    async refresh() {
      study.beat();
      if (tutorShown) tutorRead(tutorShown, true);
      try {
        await listing.read(false);
        // Notes are files another device may have changed: the record's change token does not cover them.
        await notebooks.refresh();
      } catch (e) {
        win.fail(e);
      }
    },

    navigation: navigator.navigation,
    pages: pageReads.pages,

    lessons,
    splits,
    study,
    sittings,
    tutor,
    work: navigator.work,
    notes,
    spaceViews,
    async setBridge(bridge, change) {
      await listing.act((r) => r.setBridge(bridge, change));
    },
    async setStyle(id, style) {
      await listing.act((r) => r.space(id).set(id, style));
    },
    async renameSpace(id, title) {
      const text = title.trim();
      win.set({ editing: null });
      if (!text || win.snapshot().spaces.find((s) => s.id === id)?.title === text) return;
      await listing.act((r) => r.space(id).set(id, { title: text }));
    },
    archive: archiving.archive,

    sidebar: sidebar.edits,
    setAppearance(change) {
      const appearance = { ...win.snapshot().appearance, ...change };
      win.set({ appearance });
      writes.write(APPEARANCE, serializeAppearance(appearance));
    },
    dismissMoveNotice() {
      win.set({ moveNotice: null });
    },
    dismissNotice() {
      win.set({ notice: null });
    },
  };
}

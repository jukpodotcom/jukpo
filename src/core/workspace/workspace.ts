/**
 * The one store the window draws, and the objects the window calls on it. The core is the source of truth and the UI
 * keeps no copy: the UI calls an intent on the object that owns it, the intent changes the record or the device folder
 * through the port, the workspace publishes a new snapshot, and the UI draws it, so a screen cannot disagree with the
 * record. The window always starts on Home.
 *
 * Hides how its parts are wired, and:
 * - that the record may not open (a chosen folder is missing): the sidebar and Settings still work;
 * - what follows from each reading of the record: what this device keeps for forgettable Spaces is forgotten once and
 *   never waited for, a gone Space's drafts, page state and notebook go, and lesson work and routes are brought up to
 *   date;
 * - that a Space erased here takes what this device keeps for it at once, so a crash between leaves nothing behind;
 * - what the window waits for before it closes: typed text saved, an undoable archiving written, device files written.
 *
 * No method throws: a failure is `snapshot().notice` and the change is not shown as made. A selected Space that is
 * deleted, or that sync takes away, is replaced by Home.
 */
import { createDrafting } from "../drafting";
import { createSpaceViews, type SpaceViews } from "../spaces/space-view";
import { createNotesDevice, DEFAULT_NOTES } from "../notes/notes-device";
import { cardsKey, setShown, showCards } from "../notes/reads";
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
import { parseAppearance, serializeAppearance, type Appearance } from "../device/appearance";
import type { SpaceId } from "../ids";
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
import { createSpaceEdits, type SpaceEdits } from "./space-edits";
import { createListing, type Shown } from "./listing";
import { createWindowState, type Parts, type Snapshot } from "./state";
import { watchTutorReads } from "./tutor-reads";

export interface Workspace {
  snapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  /** Opens the record and reads the device folder; resolves when the first snapshot is ready. */
  start(): Promise<void>;
  refresh(): Promise<void>;

  /** Going somewhere, and what that opens and ends: see navigation.ts. */
  readonly navigation: Navigation;

  /** The New space dialog, and opening areas: see spaces.ts. Making a Space from the dialog goes to its page. */
  readonly work: SpaceWorkApi;
  /** Lessons and question banks being written, ahead and on demand: see lessons.ts. */
  readonly lessons: Lessons;
  /** Offers of splits and merges: see splits.ts. Nothing is written without `accept`. */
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
  /** How each Space's page was left: some kept on this device, some only while the window lives. */
  readonly spaceViews: SpaceViews;
  /** Renaming a Space, its icon and colour, and its bridges: see space-edits.ts. */
  readonly spaces: SpaceEdits;
  /** Archiving a Space (undoably), unarchiving it, and Delete forever: see archive.ts. */
  readonly archive: Archive;
  /** The sidebar's folders, sort, width and renaming in place: see sidebar.ts. */
  readonly sidebar: SidebarEdits;
  setAppearance(change: Partial<Appearance>): void;
  dismissNotice(): void;
  dismissMoveNotice(): void;
}

const APPEARANCE = DEVICE_FILES.appearance;

/** `models` is shared with Settings, so both see the same task settings. */
export function createWorkspace(port: Port, models: Models = createModels(port.models, TASKS, port.device)): Workspace {
  const win = createWindowState(
    {
      status: "loading",
      problem: null,
      readOnly: false,
      pendingArchive: null,
      sidebar: DEFAULT_SIDEBAR,
      appearance: parseAppearance(null),
      route: { page: "home" },
      settingsSection: "appearance",
      editing: null,
      notesOpen: DEFAULT_NOTES.panelOpen,
      notesWidth: DEFAULT_NOTES.panelWidth,
      notesPageHint: !DEFAULT_NOTES.pageHintDismissed,
      moveNotice: null,
      revision: 0,
      notice: null,
    },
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
      // Unsaved notes are rescued, not forgotten.
      void notebooks.rescueStashes(forgettable);
      void forgetLeftovers(forgettable);
    },
    shown: follow,
  });
  let rules: Rules = DEFAULT_RULES;
  const lessons = createLessons({
    modelWork: models.work,
    teaching: createTeaching(models.asking),
    record: () => listing.record(),
    rules: () => rules,
    now: () => port.clock.now(),
    changed: () => listing.read(),
    // A cache that cannot be read starts empty: it is only a guess at what to prepare.
    memory: {
      read: () => port.device.readText(DEVICE_FILES.lessons).catch(() => null),
      write: (text) => port.device.writeText(DEVICE_FILES.lessons, text),
    },
  });
  const lessonWork = createLessonWork(lessons);
  const forgetLeftovers = forgetOnce(
    (gone) => {
      const record = listing.record();
      return record
        ? removeAll([
            notesDevice.forgetSpaces(gone),
            forgetSpaceDrafts(port.device, gone),
            record.forgetKeptAside(gone),
          ])
        : Promise.resolve();
    },
    (e) => win.fail(e),
  );
  const grader = createGrader({
    record: () => listing.record(),
    models: models.asking,
    rules: () => rules,
    shown: () => spaceIn(win.snapshot().route),
  });
  const drafting = createDrafting(models.asking);
  const splits = createSplits({
    drafting,
    record: () => listing.record(),
    device: port.device,
    now: () => port.clock.now(),
    utcOffset: (at) => port.clock.utcOffset(at),
    changed: () => listing.read(),
    regenerate: (space, ideas) => lessonWork.ideasChanged(space, ideas),
    folder: (name, spaces) => sidebar.gather(name, spaces),
  });
  const spaceWork = createSpaceWork({
    modelSettings: models.settings,
    modelWork: models.work,
    drafting,
    random: port.random,
    record: () => listing.record(),
    changed: () => listing.read(),
    areaWritten: (space, area) => lessonWork.areaWritten(space, area),
    shown: () => spaceIn(win.snapshot().route),
  });
  // The model's reading of an answer is an event like any other: read the record again when a batch is over.
  grader.subscribe(() => {
    // A failed read leaves the screens as they were; the next change reads again.
    if (!grader.state().grading) void listing.read().catch(() => undefined);
  });
  const tutor = createTutor(
    models.asking,
    async (space, idea) => {
      const record = listing.record();
      return record ? readContext(record.space(space), idea) : null;
    },
    () => port.clock.now(),
  );
  const study = createStudy({
    record: () => listing.record(),
    rules: () => rules,
    now: () => port.clock.now(),
    random: port.random,
    device: port.device,
    lessons,
    splits: {
      propose: (s, o) => splits.propose(s, o),
      busy: () => {
        const phase = splits.state().proposal?.phase;
        return phase === "drafting" || phase === "writing";
      },
    },
    grading: grader,
    reads: {
      show(idea, ready) {
        const { seen, hint } = showCards(notesDevice.get(), idea, ready, port.clock.now());
        notesDevice.update(() => seen);
        return hint;
      },
      hide: (idea) =>
        notesDevice.update((d) => ({ ...d, reads: setShown(d.reads, cardsKey(idea), false, port.clock.now()) })),
      recent: (space, idea) => notes.recentRead(space, idea),
    },
    noteStarted: (space) => void notebooks.refresh(space),
    changed: () => listing.read(),
  });
  const sittings = createSittings({
    record: () => listing.record(),
    reading: () => listing.reading(),
    rules: () => listing.record()?.rules ?? DEFAULT_RULES,
    now: () => port.clock.now(),
    utcOffset: (at) => port.clock.utcOffset(at),
    random: port.random,
    device: port.device,
    study,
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
  const notesDevice = createNotesDevice(
    port.device,
    () => port.clock.now(),
    (e) => win.set({ notice: learnerMessage(e) }),
    () => rules.notesMinutes * 60_000,
  );
  const { notes, notebooks } = createNotes({
    port,
    state: win,
    listing,
    device: notesDevice,
    rules: () => rules,
    readsChanged: () => void study.outside.readsChanged(),
    allNotes: () => pageReads.allNotes(),
  });
  const spaceViews = createSpaceViews(notesDevice);
  const tutorReads = watchTutorReads({
    tutor,
    study,
    route: () => win.snapshot().route,
    device: notesDevice,
    now: () => port.clock.now(),
  });
  const navigator = createNavigation({
    state: win,
    record: () => listing.record(),
    sidebar,
    work: spaceWork,
    study,
    sittings,
    moved(from) {
      lessonWork.opened(spaceIn(win.snapshot().route), spaceIn(from));
      tutorReads.check();
    },
  });
  const pageReads = createPages({
    clock: port.clock,
    state: win,
    listing,
    archiving,
    offers: (state) => splits.offers(state),
    recent: (space, idea) => notes.recentRead(space, idea) !== null,
  });
  let starting: Promise<void> | null = null;

  function build(parts: Parts, entries: readonly SpaceEntry[]): Pick<Snapshot, "spaces" | "rows" | "archive"> {
    const spaces = orderSpaces(archiving.shown(entries, parts.pendingArchive), parts.sidebar.sort);
    return { spaces, rows: rows(spaces, parts.sidebar), archive: archivedOf(entries, port.clock.now()) };
  }

  function follow({ gone, live, changed, from, recovered }: Shown): void {
    for (const id of gone) forgetDrafts(id);
    spaceViews.keepSpaces([...live]);
    notebooks.keepSpaces(live);
    // The Space on screen may owe lesson work after a change from sync (a report from another device, say).
    if (changed) {
      const on = spaceIn(from);
      if (on) lessonWork.recordChanged(on);
      void study.outside.recordChanged();
    }
    if (recovered) navigator.recovered(from);
  }

  /**
   * Forgets what this device keeps for Spaces erased here, given only Spaces the record says may be forgotten. Never
   * rejects: a failure is a notice, once per Space.
   */
  function forgetErased(gone: ReadonlySet<SpaceId>): Promise<void> {
    sidebar.forget(gone);
    return forgetLeftovers(gone);
  }

  /** Ends the drafts under way in a Space that is going or gone, so nothing they do is written to it. */
  function forgetDrafts(id: SpaceId): void {
    spaceWork.forgetSpace(id);
    lessons.forgetSpace(id);
  }

  async function begin(): Promise<void> {
    // A device file that cannot be read is the default: nothing the learner wrote is lost by showing it.
    const stored = parseSidebar(await port.device.readText(DEVICE_FILES.sidebar).catch(() => null));
    const appearance = parseAppearance(await port.device.readText(APPEARANCE).catch(() => null));
    // The rules come first: the device's reads are kept for the window they name.
    rules = parseRules(await port.device.readText(DEVICE_FILES.rules).catch(() => null));
    await notesDevice.load();
    win.set({
      sidebar: stored,
      appearance,
      notesOpen: notesDevice.get().panelOpen,
      notesWidth: notesDevice.get().panelWidth,
      notesPageHint: !notesDevice.get().pageHintDismissed,
    });
    const moveNotice = await port.shell.storage().then(
      (s) => s.notice,
      () => null,
    );
    win.set({ moveNotice });
    await splits.load();
    try {
      const record = await listing.open();
      win.set({ readOnly: record.readOnly });
      void grader.flush();
      await listing.read();
    } catch (e) {
      win.set({ status: "failed", problem: learnerMessage(e) });
    }
  }

  port.window.beforeClose(async () => {
    await Promise.all([notebooks.flush(), study.highlights.saveMargins(), archiving.archive.commit()]);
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
      study.outside.minute();
      tutorReads.beat();
      try {
        await listing.read(false);
        // The record's change token does not cover notes, which another device may have changed.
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
    spaces: createSpaceEdits(win, listing),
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

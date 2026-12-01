/**
 * The workspace/ folder owns the one store the window draws (this module, which
 * wires the rest), its published snapshot (state), the record's reading the
 * window shows and reading it again (listing), the device files the window
 * remembers (device-writes), the route and where it goes when its Space is gone
 * (route), where the learner was in each Space this session (places), and where
 * the window finds itself again at launch (reopen). The window always starts on
 * Home.
 *
 * The workspace: what the window shows and every change the learner can make
 * to it, as one store the UI subscribes to. The core is the source of truth;
 * the UI keeps no copy of it.
 *
 * How state flows: a person does something in the window; the UI calls one
 * intent method here (`createSpace`, `drop`, `go`, `setSort`…); the intent
 * changes the record or the device folder through the port; the workspace
 * replaces its snapshot with a new object and tells its subscribers; the UI
 * reads `snapshot()` (React: `useSyncExternalStore`) and draws it. There is no
 * second place state lives, so a screen cannot disagree with the record.
 *
 * Hides:
 * - the order of the sidebar: the sort and the folders (sidebar/), applied once
 *   in `snapshot().rows`, with a closed folder's Spaces left out;
 * - persistence: the sidebar (sort, width, folders) and the appearance are
 *   written to the device folder after each change, one write at a time and in
 *   order, and a write that fails is a notice, not a lost change on screen;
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
 * - archiving a Space: it is held back for `undoSeconds` (the window's toast
 *   counts them and calls `commitArchive`; Undo calls `undoArchive`), and only
 *   then, or when the window closes, is written to the Archive. A crash or a kill
 *   during the hold loses the archiving (the Space stays), the safe way round.
 *   Nothing is ever erased but by Delete forever, asked for in the Archive; one
 *   another device deleted forever is erased here when the record is read again
 *   (carrying out that choice), and this device's sidebar and notes state for it
 *   are forgotten.
 *
 * What a caller may rely on: no method throws; a failure is `snapshot().notice`
 * and the change is not shown as made. A selected Space that is deleted, or
 * that sync takes away, is replaced by Home (route.ts).
 */
import { createDrafting } from "../drafting";
import { exportEverything, exportNotice, exportSpace, NOTE_GONE, readExported, unsavedNotice } from "../notes/export";
import type { Notebook } from "../notes/notebook";
import { createNotebooks } from "../notes/notebooks";
import { createSpaceViews, type SpaceViews } from "../spaces/space-view";
import { createNotesDevice, DEFAULT_NOTES, panelWidth } from "../notes/notes-device";
import { cardsKey, hintText, readLately, setShown, showCards, tutorKey, type Recent } from "../notes/reads";
import { createModels, type Models } from "../models/models";
import { TASKS } from "../tasks";
import { forgetSpaceDrafts } from "../grading";
import { forgetOnce, removeAll } from "../device/forget-once";
import { DEFAULT_RULES, parseRules, type Rules } from "../learning/rules";
import { DEVICE_FILES } from "../device/device-files";
import { createPlaces, landing, type Place } from "./places";
import { dayOf } from "../record/calendar";
import type { ActivityDay, HistoryEntry } from "../record/history";
import { createSpaceWork, type SpaceWorkApi } from "../spaces/spaces";
import { createLessonWork } from "../study/lesson-work";
import { createLessons, type Lessons } from "../study/lessons";
import { createTeaching } from "../teaching";
import { createGrader } from "../study/grader";
import { createSplits, type Offer, type SplitsApi } from "../spaces/splits";
import { createStudy, type Study } from "../study/study";
import { createSittings, type BeginOptions, type Sittings } from "../study/sittings";
import { createTutor, readContext, type Tutor } from "../tutor";
import type { BridgeChange, SpaceChange } from "../types";
import { ideaIn, type SpaceState } from "../record/replay";
import { learningOf, type SpaceLearning } from "../learning";
import { parseAppearance, serializeAppearance, type Appearance } from "../device/appearance";
import { newId, type BridgeId, type EventId, type FolderId, type IdeaId, type SpaceId } from "../ids";
import { learnerMessage } from "../learner-message";
import type { BridgeView, Reading, SpaceBridge, SpaceEntry } from "../record/record";
import { writeRefusal } from "../record/record";
import { RESCUED_FOLDER, rescueNotes } from "../notes/rescued";
import { stillReadWords } from "./still-read";
import { recovered, spaceIn, type Route, type SettingsSection } from "./route";
import { searchItems, type SearchItem, type SearchTarget } from "../spaces/search";
import { addFolder, deleteFolder, dropOnto, forgetSpaces, moveTo, pick, renameFolder, reveal, setOpen, type DropTarget, type Folder, type PickerRow } from "../sidebar/folders";
import { orderSpaces, type SortId } from "../sidebar/order";
import { clampWidth, DEFAULT_SIDEBAR, inSidebarOrder, parseSidebar, rows, serializeSidebar, withFolders, type Sidebar } from "../sidebar/store";
import type { Port } from "../port";
import { createDeviceWrites } from "./device-writes";
import { createListing, type Shown } from "./listing";
import { createWindowState, type Editing, type Parts, type Snapshot } from "./state";

/** A Space's page: its state, and its bridges to ideas in other Spaces (dismissed ones included, so they can be shown as dismissed). */
export interface SpaceView {
  readonly state: SpaceState;
  /** How its ideas stand as of the minute it was read (learning/). */
  readonly learning: SpaceLearning;
  readonly bridges: readonly SpaceBridge[];
  /** Splits and merges the Space is offered now (offers dismissed in the last 30 days left out); see splits.ts. */
  readonly offers: readonly Offer[];
}

/** A live Space as Home and All notes read it: its entry, its state, and how its ideas stand as of the minute it was read (learning/). */
export interface SpaceRead {
  readonly entry: SpaceEntry;
  readonly state: SpaceState;
  readonly learning: SpaceLearning;
}

/** Home: every live Space, the one most recently worked in first, with the bridges and the days that had answers or changes. */
export interface HomeView {
  readonly spaces: readonly SpaceRead[];
  readonly bridges: readonly BridgeView[];
  readonly activity: readonly ActivityDay[];
  /** Today, for the person using it: "2026-11-22". */
  readonly today: string;
}

/** All notes as its page reads it: every live Space in the sidebar's order (closed folders included), as Home reads them; the notes are each Space's notebook's. */
export interface NotesPageRead {
  readonly spaces: readonly SpaceRead[];
}

/** What an export takes: one note ("space" is the notebook), one Space's notes, or every Space's. */
export type ExportScope = { readonly space: SpaceId; readonly note?: string } | "everything";

/** History as its page reads it: the lines (oldest first) and how each line's Space looks, by id. */
export interface HistoryRead {
  readonly entries: readonly HistoryEntry[];
  readonly spaces: ReadonlyMap<SpaceId, { readonly title: string; readonly icon: string | null; readonly colour: string | null }>;
  /** Today, for the person using it: "2026-11-22". */
  readonly today: string;
}

export interface Workspace {
  snapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  /** Opens the record and reads the device folder; resolves when the first snapshot is ready. */
  start(): Promise<void>;
  refresh(): Promise<void>;

  go(route: Route): void;
  setSettingsSection(section: SettingsSection): void;
  /** Goes to what a search result is, and unfolds its Space's folder; a note opens on All notes. */
  open(target: SearchTarget): void;
  /** Every Space, area and idea, in the sidebar's order; read when the search opens. */
  searchIndex(): Promise<SearchItem[]>;
  /** The notes with text, read when the search opens and after `searchIndex` (reading them takes longer, so the rest is not kept waiting). */
  searchNotes(): Promise<SearchItem[]>;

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
  /** Start: begins a visit for `options.intent` (Both if not said), in `options.space`, else the Space that intent is best served in, and goes to it; a notice if nothing is there to do. */
  startSitting(options: BeginOptions): Promise<void>;
  /** "Explain it simpler" and "Ask anything" on the idea being studied: see tutor/index.ts. */
  readonly tutor: Tutor;
  /** A Space as its page shows it, read now; null while the record is not open. */
  readSpace(id: SpaceId): Promise<SpaceView | null>;
  /**
   * History, read now: one Space's, or (null) every Space's that has not been erased, archived ones included (they can come
   * back). Read only when History is opened: nothing else reads every line.
   */
  readHistory(id: SpaceId | null): Promise<HistoryRead>;
  /** A Space's answers and changes by day, for its page's grid (kept until its logs change, so a page read reads no log). */
  readActivity(id: SpaceId): Promise<readonly ActivityDay[]>;
  /** The Space's big picture, as the model wrote it (Markdown for the prose renderer), or null while it has none or it cannot be read. */
  readOverview(id: SpaceId): Promise<string | null>;
  readHome(): Promise<HomeView>;
  /**
   * All notes: the Spaces, from the one reading (each Space's notes are its notebook's). Null until the window has first read
   * the record: its Spaces are not known yet, which is not the same as no notes.
   */
  readNotesPage(): Promise<NotesPageRead | null>;
  /** All notes' first-visit line is dismissed, for good on this device. */
  dismissNotesPageHint(): void;
  /** "Start the recall" on a due note: the idea's page, at practice (its key points that are ready come first). */
  recall(space: SpaceId, idea: IdeaId): Promise<void>;
  /** Saves every note's unsaved text, and keeps in the device folder what could not be saved (the window is closing or reloading). */
  flushNotes(): Promise<void>;
  /** A Space's notebook (its notes panel's state), made when first asked for and kept while the window lives and the Space does. */
  notebook(space: SpaceId): Notebook;
  /** How each Space's page was left: folded areas and "Revisits only" (kept on this device), scroll, graph and camera (kept while the window lives). */
  readonly spaceViews: SpaceViews;
  /** Opens or closes the notes panel, and remembers it. */
  setNotesOpen(open: boolean): void;
  /** Sets the panel's width (brought within its bounds) and remembers it: call it when a resize ends, not on every move. */
  setNotesWidth(px: number): void;
  /** Makes an idea's note if it has none, opens the panel and brings the note into view. */
  addNote(space: SpaceId, idea: IdeaId): Promise<void>;
  /** Takes a highlight off an idea of the Space (the notes panel lists them all, including those made on an earlier lesson). */
  removeHighlight(space: SpaceId, highlight: EventId): Promise<void>;
  /**
   * Writes notes as Markdown files into a folder the learner picks (one note, a Space's, or every Space's; an idea's highlights at
   * the end of its file; what was typed saved first); where they went, or null if they cancelled, it failed, or what was typed in a
   * note it takes could not be saved (then `notice` says).
   */
  exportNotes(scope: ExportScope): Promise<string | null>;
  /**
   * Whether an idea's material (its note, or its Space's notebook) was read within the rules' window, and until when:
   * what an answer on the idea asks before it counts. Device-local; null if not.
   */
  recentRead(space: SpaceId, idea: IdeaId): Recent | null;
  /** The line that tells the learner the rule, with the window the rules name. */
  readsHint(): string;
  /** The learner keeps or dismisses a bridge (or changes its sentence). */
  setBridge(bridge: BridgeId, change: BridgeChange): Promise<void>;
  /** Changes a Space's icon and colour (names from style.ts). */
  setStyle(id: SpaceId, style: Pick<SpaceChange, "icon" | "colour">): Promise<void>;
  renameSpace(id: SpaceId, title: string): Promise<void>;
  /** Archives a Space, undoably: it goes from the sidebar at once and is written to the Archive by `commitArchive` (a second archiving commits the first). */
  archiveSpace(id: SpaceId): Promise<void>;
  /** Undo: the Space just deleted comes back as it was; nothing was written. */
  undoArchive(): void;
  /** The undo time is over (or the window is closing): the Space just archived is written to the Archive. */
  commitArchive(): Promise<void>;
  /** The Archive's Unarchive. */
  unarchiveSpace(id: SpaceId): Promise<void>;
  /** The Archive's Delete forever, the only way anything is erased: on this device and, as they sync, on the others. */
  eraseSpace(id: SpaceId): Promise<void>;
  createFolder(): void;
  renameFolder(id: FolderId, title: string): void;
  deleteFolder(id: FolderId): void;
  toggleFolder(id: FolderId): void;
  /** Starts or ends renaming in place. */
  edit(editing: Editing): void;

  drop(space: SpaceId, onto: DropTarget): void;
  /** Picking a row of the Move to… picker. */
  moveTo(space: SpaceId, row: PickerRow): void;

  setSort(sort: SortId): void;
  /** Sets and remembers the sidebar's width (a drag in progress is the sidebar's own business, and only its end comes here). */
  setWidth(width: number): void;
  /** Collapses the sidebar to its rail, or brings it back, and remembers which. */
  setCollapsed(collapsed: boolean): void;
  setAppearance(change: Partial<Appearance>): void;
  dismissNotice(): void;
  dismissMoveNotice(): void;
}

const DAY = 86_400_000;

const SIDEBAR = DEVICE_FILES.sidebar;
const APPEARANCE = DEVICE_FILES.appearance;

/** The live Spaces of `entries` the window shows: one held for archive's Undo or being archived (`hidden`) is left out until it is written or undone. */
const shownOf = (entries: readonly SpaceEntry[], hidden: (id: SpaceId) => boolean): SpaceEntry[] => entries.filter((s) => s.status === "live" && !hidden(s.id));

/** Each of `entries` as read from one reading, its ideas as they stand at `now` under the record's rules. */
const spaceReads = (pass: Reading, rules: Rules, entries: readonly SpaceEntry[], now: number): Promise<SpaceRead[]> =>
  Promise.all(
    entries.map(async (entry) => {
      const state = await pass.state(entry.id);
      return { entry, state, learning: learningOf(state, rules, now) };
    }),
  );

/** `models` is shared with Settings, so both see the same task settings and a refusal is heard where Settings listens. */
export function createWorkspace(port: Port, models: Models = createModels(port.models, TASKS, port.device)): Workspace {
  const win = createWindowState(
    { status: "loading", problem: null, readOnly: false, pendingArchive: null, sidebar: DEFAULT_SIDEBAR, appearance: parseAppearance(null), route: { page: "home" }, settingsSection: "appearance", editing: null, notesOpen: DEFAULT_NOTES.panelOpen, notesWidth: DEFAULT_NOTES.panelWidth, notesPageHint: !DEFAULT_NOTES.pageHintDismissed, moveNotice: null, revision: 0, notice: null },
    (parts) => build(parts, listing.entries()),
  );
  const writes = createDeviceWrites(port.device, (e) => win.fail(e));
  const listing = createListing({
    port,
    state: win,
    hidden: (id) => hiddenBy(win.snapshot().pendingArchive)(id),
    publish: (forgettable, change) => setSidebar(withFolders(win.snapshot().sidebar, (f) => forgetSpaces(f, forgettable)), change),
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
    folder: (name, spaces) => {
      const id = makeFolderId();
      setSidebar(withFolders(win.snapshot().sidebar, (f) => spaces.reduce((next, s) => moveTo(next, s, id), addFolder(f, id, name))));
    },
  });
  const spaceWork = createSpaceWork({ modelSettings: models.settings, modelWork: models.work, drafting, random: port.random, record: () => listing.record(), changed: () => listing.read(), areaWritten: (space, area) => lessonWork.areaWritten(space, area), shown: () => spaceIn(win.snapshot().route) });
  // The model's reading of an answer is an event like any other: the screens read the record again when a batch is over.
  grader.subscribe(() => {
    // A read that fails leaves the screens as they were; the next change reads again.
    if (!grader.state().grading) void listing.read().catch(() => undefined);
  });
  /** The 30-minute rule, asked of this device's reads in the window the rules name. */
  const readNow = (space: SpaceId, idea: IdeaId): Recent | null => readLately(notesDevice.get().reads, space, idea, port.clock.now(), rules.notesMinutes * 60_000);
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
      recent: (space, idea) => readNow(space, idea),
    },
    noteStarted: (space) => void notebooks.refresh(space),
    changed: () => listing.read(),
  });
  const sittings = createSittings({
    record: () => listing.record(), reading: () => listing.reading(), rules: () => listing.record()?.rules ?? DEFAULT_RULES, now: () => port.clock.now(), utcOffset: (at) => port.clock.utcOffset(at), random: port.random, device: port.device, study,
    ensureOverview: (space) => spaceWork.ensureOverview(space),
    grading: grader,
  });
  /** Spaces whose archiving is being written: out of every list, as while held, until the read after the write. */
  const archiving = new Set<SpaceId>();
  const hiddenBy = (held: Snapshot["pendingArchive"]) => (id: SpaceId) => id === held?.id || archiving.has(id);
  /** Archivings asked so far: the latest one asked is the one held for Undo. */
  let archiveAsks = 0;
  const notesDevice = createNotesDevice(port.device, () => port.clock.now(), (e) => win.set({ notice: learnerMessage(e) }), () => rules.notesMinutes * 60_000);
  // A note opened or closed changes what an answer counts for: the question on the idea page says so at once.
  // A notebook lists its notes from the reading shown (its Space's logs are not read again for them; the note files are listed fresh).
  const notebooks = createNotebooks({
    record: () => listing.record(),
    notes: async (space) => (await listing.reading())?.notes(space) ?? [],
    device: notesDevice,
    now: () => port.clock.now(),
    readsChanged: () => void study.retag(),
    // What was typed in a Space that sync took away is not lost with it, and the learner is told once. The file is named for
    // the learner's day, as Home and History say it.
    rescue: {
      keep: async (id, drafts) => void (await rescueNotes(port.record, listing.title(id) ?? "", drafts, dayAt(port.clock.now()))),
      kept: (id) => win.set({ notice: `Your unsaved note for “${listing.title(id) ?? "a Space"}” was saved to ${RESCUED_FOLDER}.` }),
      notKept: (id) => win.set({ notice: `Your unsaved note for “${listing.title(id) ?? "a Space"}” could not be saved to ${RESCUED_FOLDER} yet. It is kept on this device and tried again at the next start.` }),
    },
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
  let starting: Promise<void> | null = null;

  /** The rest of the snapshot for these parts: the Spaces sorted, the rows drawn, the Archive listed. */
  function build(parts: Parts, entries: readonly SpaceEntry[]): Pick<Snapshot, "spaces" | "rows" | "archive"> {
    const spaces = orderSpaces(shownOf(entries, hiddenBy(parts.pendingArchive)), parts.sidebar.sort);
    const now = port.clock.now();
    const archive = entries
      .filter((s) => (s.status === "archived" || s.status === "deleted") && s.archivedAt !== null && !s.stillRead)
      .map((entry) => {
        const daysAgo = Math.max(0, Math.floor((now - entry.archivedAt!) / DAY));
        return { entry, daysAgo, unarchivable: entry.status === "archived" };
      })
      .sort((a, b) => b.entry.archivedAt! - a.entry.archivedAt! || (a.entry.id < b.entry.id ? -1 : 1));
    return { spaces, rows: rows(spaces, parts.sidebar), archive };
  }

  /** The learner's day at `at`: "2026-11-22". */
  const dayAt = (at: number): string => dayOf(at, port.clock.utcOffset(at));

  // ---- where the learner was in each Space (places.ts): kept as the page, the idea session and the sitting change, for this session only.
  const places = createPlaces();
  const keepPlace = (): void => places.keep(win.snapshot().route, study.state(), sittings.state());
  /** Every move, counted: going into a Space lands on its place only if the learner has not gone elsewhere meanwhile. */
  let moves = 0;

  /**
   * Going into a Space that has a place: there, once it is known that the idea is still in the Space; its page when it is not, or
   * when the question it was on is gone or answered, or nothing is left to sit. The window stays where it is meanwhile.
   */
  async function enter(space: SpaceId, place: Place): Promise<void> {
    const move = moves;
    const still = () => moves === move;
    // A Space that cannot be read has no idea to keep a place in: the route falls back as if it were gone.
    const record = listing.record();
    const st = place.kind === "idea" && record ? await record.space(space).state().catch(() => null) : null;
    if (!still()) return;
    const on = { page: "space", space } as const;
    const to = landing(space, place, (idea) => (st && st.status === "live" ? ideaIn(st, idea) !== undefined : false));
    if (to.kind === "sitting") {
      // As Start does, but not taken to the sitting's page after the learner moved: then it is let go at once.
      const started = await sittings.begin({ space, intent: to.intent }, (at) => (still() ? visit({ page: "sitting", space: at }) : void sittings.leave()));
      if (still() && !(started && sittings.state())) visit(on);
      return;
    }
    visit(to.route);
    if (!to.step) return;
    const here = moves;
    await opening;
    if (moves !== here) return;
    const shown = to.step.kind === "card" ? (await study.continueLesson(), true) : await study.resume(to.step.question);
    if (!shown && moves === here) visit(on);
  }

  /** Shows `sidebar` (with `change`), and writes it if it changed. */
  function setSidebar(sidebar: Sidebar, change: Partial<Parts> = {}): void {
    const changed = sidebar !== win.snapshot().sidebar;
    win.set({ sidebar, ...change });
    if (changed) writes.write(SIDEBAR, serializeSidebar(sidebar));
  }

  const folders = () => win.snapshot().sidebar.folders;
  const makeFolderId = (): FolderId => newId("f", port.random);

  /** What search goes through: the live Spaces in the sidebar's order, closed folders included (a Space in a closed folder is just as findable). */
  const searchOrder = (): SpaceEntry[] => inSidebarOrder(win.snapshot().spaces, win.snapshot().sidebar);

  /**
   * What All notes holds, and so what exporting everything writes: the live Spaces of one reading, in search's order, without
   * one held for archive's Undo. One list, so the page's "Everything" is what it exports.
   */
  const notesOrder = (pass: Reading): SpaceEntry[] => {
    const shown = new Set(shownOf(pass.spaces, hiddenBy(win.snapshot().pendingArchive)).map((s) => s.id));
    return searchOrder().filter((e) => shown.has(e.id));
  };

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
    if (!recovered) return;
    moved(from);
    if (sittings.state()) void sittings.leave();
    if (study.state()) void study.leave();
  }

  /**
   * What this device keeps for Spaces erased here (their folder entries, kept-aside lines, unsaved notes, unsent answers), given
   * only the Spaces the record says may be forgotten. Never rejects: a failure is a notice, once per Space.
   */
  function forgetErased(gone: ReadonlySet<string>): Promise<void> {
    setSidebar(withFolders(win.snapshot().sidebar, (f) => forgetSpaces(f, gone)));
    return forgetLeftovers(gone);
  }

  /** A Space that is going, or gone: the drafts under way in it end, so nothing they were doing is written to it. */
  function forgetDrafts(id: SpaceId): void {
    spaceWork.forgetSpace(id);
    lessons.forgetSpace(id);
  }

  /** Writes the delete that was waiting for its undo time to pass, if there is one. */
  async function commitArchive(): Promise<void> {
    const pending = win.snapshot().pendingArchive;
    if (!pending) return;
    archiving.add(pending.id);
    win.set({ pendingArchive: null });
    await writeArchive(pending.id);
  }

  /** Writes a Space's archiving; it stays out of the lists meanwhile, and comes back only if the write failed. */
  async function writeArchive(id: SpaceId): Promise<void> {
    archiving.add(id);
    // Drafts under way in it are ended first: nothing they were doing may be written to a Space that is going.
    forgetDrafts(id);
    await listing.act((r) => r.archiveSpace(id));
    archiving.delete(id);
    win.set({});
  }

  /** Starts once: a second call (a remounted window) waits for the first. */
  async function begin(): Promise<void> {
    // A sidebar, appearance or rules file that cannot be read is the default: nothing the learner wrote is lost by showing it.
    const sidebar = parseSidebar(await port.device.readText(SIDEBAR).catch(() => null));
    const appearance = parseAppearance(await port.device.readText(APPEARANCE).catch(() => null));
    // The rules come first: the device's reads are kept for the window they name.
    rules = parseRules(await port.device.readText(DEVICE_FILES.rules).catch(() => null));
    await notesDevice.load();
    win.set({ sidebar, appearance, notesOpen: notesDevice.get().panelOpen, notesWidth: notesDevice.get().panelWidth, notesPageHint: !notesDevice.get().pageHintDismissed });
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
    await Promise.all([notebooks.flush(), commitArchive()]);
    await writes.settled();
  });
  study.subscribe(keepPlace);
  sittings.subscribe(keepPlace);

  function setNotesOpen(open: boolean): void {
    if (win.snapshot().notesOpen === open) return;
    win.set({ notesOpen: open });
    notesDevice.update((d) => ({ ...d, panelOpen: open }));
  }

  function setNotesWidth(px: number): void {
    const notesWidth = panelWidth(px);
    if (win.snapshot().notesWidth === notesWidth) return;
    win.set({ notesWidth });
    notesDevice.update((d) => ({ ...d, panelWidth: notesWidth }));
  }

  /**
   * The request the New space page is making, and the move at which the learner was last on the page showing it: when they asked,
   * or came back to its sketch or question. A fresh page (any other opening) is not that request's, so it drops it. Null: none.
   */
  let newSpaceRequest: { at: number } | null = null;

  /**
   * A learner still on the New space page lands on the new Space; one who went elsewhere finds it in the sidebar. Asked now, as
   * the Space is ready: the page was shown when it was saved (`here`), it is still this request's page, and the learner has not
   * moved since they were last on it, so a move made while it was being saved or listed (or one still being made, into a Space
   * read first), or a fresh page opened meanwhile, wins.
   */
  async function landed(make: () => Promise<{ id: SpaceId; here: boolean } | null>) {
    // A page already sketching refuses a second request: the one under way keeps its landing.
    if (spaceWork.state().newSpace.stage === "sketch") return make();
    const mine = { at: moves };
    newSpaceRequest = mine;
    const made = await make();
    const stays = newSpaceRequest === mine && moves === mine.at;
    if (newSpaceRequest === mine) newSpaceRequest = null;
    if (made?.here && stays) go({ page: "space", space: made.id });
    return made;
  }

  /** The New space page opened: back on the request under way (its sketch or question), or a fresh page that is no request's. */
  function openNewSpace(): void {
    const stage = spaceWork.state().newSpace.stage;
    spaceWork.openNewSpace();
    if (newSpaceRequest && (stage === "sketch" || stage === "ask")) newSpaceRequest.at = moves;
    else newSpaceRequest = null;
  }

  /** The sitting's page opens as soon as the sitting is under way: its first step (a lesson being written, say) is waited for there. */
  async function startSitting(options: BeginOptions): Promise<void> {
    win.set({ notice: null });
    const started = await sittings.begin(options, (space) => go({ page: "sitting", space }));
    if (!started) win.set({ notice: "Nothing is ready to study yet. Open an idea to begin." });
  }

  /**
   * Whatever moved the window (a visit, or sync recovering it to Home), once the route is published: the lesson work learns which Space is
   * now on screen, and which was, and a tutor's reply off screen stops being read. Every route change runs it, so none can skip one.
   */
  function moved(from: Route): void {
    lessonWork.opened(spaceIn(win.snapshot().route), spaceIn(from));
    showTutor();
  }

  /** The idea session being opened by the last visit, for an entry that goes on from it. */
  let opening: Promise<void> = Promise.resolve();

  /** Where the learner asked to go; going into a Space from outside it returns to where they were in it (places.ts). */
  function go(route: Route): void {
    const place = places.entering(route, win.snapshot().route);
    if (place && route.page === "space") {
      moves++;
      void enter(route.space, place);
    } else visit(route);
  }

  /** Shows `route`, as it is. */
  function visit(route: Route): void {
    const from = win.snapshot().route;
    moves++;
    // The New space page is a place: going anywhere (even to the Home it was opened from) leaves it; a sketch under way goes on.
    if (spaceWork.state().newSpace.open) spaceWork.closeNewSpace();
    // A Space made before it had a big picture (or whose model was away, or whose first try failed) is given one, once, without the learner
    // waiting: prepared ahead, since opening the page asks for nothing.
    if (route.page === "space") void spaceWork.prepareOverview(route.space);
    const opened = spaceIn(route);
    // A sitting is a session too, and drives the idea session itself: leaving its page ends it (and what it had open).
    if (route.page !== "sitting" && sittings.state()) void sittings.leave();
    // An idea's page is a session: opened on entering it and ended on leaving it.
    // Never rejects (an intent's failure is the session's `error`); the catch only keeps `opening` from throwing.
    if (route.page === "idea") opening = study.open(route.space, route.idea).catch(() => undefined);
    else if (route.page !== "sitting" && study.state()) void study.leave();
    setSidebar(opened ? withFolders(win.snapshot().sidebar, (f) => reveal(f, opened)) : win.snapshot().sidebar, { route, editing: null });
    // A reply belongs to the idea it was asked about: it goes on, and is on screen again when the learner is back on that idea.
    moved(from);
    keepPlace();
  }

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

    go,
    setSettingsSection(settingsSection) {
      win.set({ settingsSection });
    },
    open(target) {
      if (target.note !== undefined) {
        // Shown on All notes (which shows it as the learner's choice); its Space's folder unfolds as for any result.
        setSidebar(withFolders(win.snapshot().sidebar, (f) => reveal(f, target.space)));
        go({ page: "notes", open: { space: target.space, note: target.note } });
        return;
      }
      go({ page: "space", space: target.space, ...(target.area ? { area: target.area } : {}), ...(target.idea ? { idea: target.idea } : {}) });
    },
    async searchIndex() {
      const pass = await listing.reading();
      if (!pass) return [];
      return searchItems(await Promise.all(searchOrder().map((s) => pass.state(s.id))), folders());
    },
    async searchNotes() {
      const pass = await listing.reading();
      if (!pass) return [];
      const inOrder = searchOrder();
      const states = await Promise.all(inOrder.map((s) => pass.state(s.id)));
      const notes = new Map(await Promise.all(inOrder.map(async (s) => [s.id, await pass.notes(s.id).catch(() => [])] as const)));
      return searchItems(states, folders(), notes, (space, idea) => readNow(space, idea) !== null).filter((i) => i.group === "Notes");
    },

    lessons,
    splits,
    study,
    sittings,
    startSitting,
    tutor,
    work: {
      ...spaceWork,
      openNewSpace,
      startNewSpace: () => landed(() => spaceWork.startNewSpace()),
      answerQuestion: (answer) => landed(() => spaceWork.answerQuestion(answer)),
    },
    async readSpace(id) {
      const record = listing.record();
      if (!record) return null;
      const pass = (await listing.reading())!;
      const state = await pass.state(id);
      // One reading of the Space: its bridges are those of the ideas this state shows.
      return { state, learning: learningOf(state, record.rules, port.clock.now()), bridges: await pass.bridgesOf(state), offers: splits.offers(state) };
    },
    notebook: (space) => notebooks.get(space),
    flushNotes: () => notebooks.flush(),
    setNotesOpen,
    setNotesWidth,
    spaceViews,
    async addNote(space, idea) {
      if (!listing.record()) return;
      setNotesOpen(true);
      await notebooks.get(space).add(idea);
    },
    async removeHighlight(space, highlight) {
      const record = listing.record();
      if (!record) return;
      try {
        await record.space(space).unhighlight(highlight);
        await listing.read();
      } catch (e) {
        win.set({ notice: learnerMessage(e) });
      }
    },
    async exportNotes(scope) {
      const r = listing.record();
      if (!r) return null;
      try {
        win.set({ notice: null });
        const spaces = scope === "everything" ? notesOrder((await listing.reading())!).map((s) => s.id) : [scope.space];
        // What was typed is written first, so the files are what the learner sees; the notes are read from the record after. Text
        // that could not be written (changed elsewhere, a failed save) in a note this export takes stops it: the files would not hold it.
        const unsaved = (await notebooks.saveAll(spaces)).filter((u) => scope === "everything" || scope.note === undefined || u.key === scope.note);
        if (unsaved.length > 0) {
          win.set({ notice: unsavedNotice(unsaved.map((u) => u.title)) });
          return null;
        }
        const out = scope === "everything" ? exportEverything(await Promise.all(spaces.map((s) => readExported(r.space(s))))) : exportSpace(await readExported(r.space(scope.space)), scope.note);
        if (!out) {
          win.set({ notice: NOTE_GONE });
          return null;
        }
        return await port.shell.exportNotes(out.folder, out.files);
      } catch (e) {
        win.set({ notice: exportNotice(e) });
        return null;
      }
    },
    recentRead: (space, idea) => readNow(space, idea),
    readsHint: () => hintText(rules.notesMinutes),
    async readHistory(id) {
      const today = dayAt(port.clock.now());
      const shown = [...listing.entries().filter((s) => s.status === "live"), ...win.snapshot().archive.map((t) => t.entry)].filter((e) => id === null || e.id === id);
      const spaces = new Map(shown.map((e) => [e.id, { title: e.title, icon: e.icon, colour: e.colour }] as const));
      const r = listing.record();
      if (!r) return { entries: [], spaces, today };
      const lists = await Promise.all((id === null ? [...spaces.keys()] : [id]).map((s) => r.space(s).history().catch(() => [])));
      return { entries: lists.flat(), spaces, today };
    },
    async readActivity(id) {
      return (await listing.reading())?.activity(id) ?? [];
    },
    async readOverview(id) {
      // An overview that cannot be read is no overview: the page offers to write it.
      return listing.record()?.space(id).overview().catch(() => null) ?? null;
    },
    async readHome() {
      const now = port.clock.now();
      const today = dayAt(now);
      const record = listing.record();
      if (!record) return { spaces: [], bridges: [], activity: [], today };
      const pass = (await listing.reading())!;
      const states = await spaceReads(pass, record.rules, shownOf(pass.spaces, hiddenBy(win.snapshot().pendingArchive)), now);
      const when = (e: SpaceEntry) => e.lastActivity ?? e.created ?? 0;
      states.sort((a, b) => when(b.entry) - when(a.entry) || (a.entry.id < b.entry.id ? -1 : 1));
      // A bridge into a Space held for Undo would lead nowhere: only bridges between the Spaces shown.
      const shown = new Set(states.flatMap((s) => s.state.areas.flatMap((a) => a.ideas.map((i) => i.id as string))));
      const bridges = (await pass.bridges()).filter((b) => shown.has(b.ends[0]) && shown.has(b.ends[1]));
      return { spaces: states, bridges, activity: await pass.activity(), today };
    },
    async readNotesPage() {
      // The page lists the Spaces in the sidebar's order, which is known only once the window has read them.
      if (win.snapshot().status === "loading") return null;
      const record = listing.record();
      if (!record) return { spaces: [] };
      const pass = (await listing.reading())!;
      return { spaces: await spaceReads(pass, record.rules, notesOrder(pass), port.clock.now()) };
    },
    dismissNotesPageHint() {
      if (!win.snapshot().notesPageHint) return;
      win.set({ notesPageHint: false });
      notesDevice.update((d) => ({ ...d, pageHintDismissed: true }));
    },
    async recall(space, idea) {
      visit({ page: "idea", space, idea });
      const here = moves;
      await opening;
      if (moves === here) await study.practice();
    },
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
    async archiveSpace(id) {
      const record = listing.record();
      const entry = listing.entries().find((s) => s.id === id && s.status === "live");
      if (!record || !entry) return;
      const refused = writeRefusal(record.readOnly, entry, "archive");
      if (refused) return win.set({ notice: learnerMessage(refused) });
      // It leaves every list at once (Home and the pages read again: `revision`), and its route with it.
      const ask = ++archiveAsks;
      archiving.add(id);
      const to = recovered(win.snapshot().route, (s) => s === id);
      if (to) go(to);
      win.set({ notice: null, revision: win.snapshot().revision + 1 });
      // One hold at a time, and its Undo is the latest archiving asked: what was held (or came to be held while an earlier one was
      // written) is written first; an archiving overtaken meanwhile by a newer one is written as a second archiving writes the first.
      while (win.snapshot().pendingArchive && ask === archiveAsks) await commitArchive();
      if (ask !== archiveAsks) return writeArchive(id);
      archiving.delete(id);
      win.set({ pendingArchive: { id, title: entry.title, seconds: rules.undoSeconds } });
    },
    undoArchive() {
      if (win.snapshot().pendingArchive) win.set({ pendingArchive: null, revision: win.snapshot().revision + 1 });
    },
    commitArchive,
    async unarchiveSpace(id) {
      await listing.act((r) => r.unarchiveSpace(id));
    },
    async eraseSpace(id) {
      await listing.act(async (r) => {
        // What this device keeps for the erased Spaces goes with them, not at the read after: a crash between leaves nothing behind.
        const going = await r.eraseSpace(id).catch((e: unknown) => {
          throw stillReadWords(e, id, (sid) => listing.entries().find((s) => s.id === sid)?.title);
        });
        await notebooks.discard(new Set(going));
        await forgetErased(new Set(going));
      });
    },

    createFolder() {
      const id = makeFolderId();
      setSidebar(withFolders(win.snapshot().sidebar, (f) => addFolder(f, id)), { editing: { kind: "folder", id }, notice: null });
    },
    renameFolder(id, title) {
      setSidebar(withFolders(win.snapshot().sidebar, (f) => renameFolder(f, id, title)), { editing: null });
    },
    deleteFolder(id) {
      setSidebar(withFolders(win.snapshot().sidebar, (f) => deleteFolder(f, id)));
    },
    toggleFolder(id) {
      const open = folders().folders.find((f: Folder) => f.id === id)?.open ?? true;
      setSidebar(withFolders(win.snapshot().sidebar, (f) => setOpen(f, id, !open)));
    },
    edit(editing) {
      win.set({ editing });
    },

    drop(space, onto) {
      setSidebar(withFolders(win.snapshot().sidebar, (f) => dropOnto(f, space, onto)));
    },
    moveTo(space, row) {
      const picked = pick(folders(), space, row, makeFolderId);
      setSidebar(withFolders(win.snapshot().sidebar, () => picked.state), picked.rename ? { editing: { kind: "folder", id: picked.rename } } : {});
    },

    setSort(sort) {
      setSidebar({ ...win.snapshot().sidebar, sort });
    },
    setWidth(width) {
      setSidebar({ ...win.snapshot().sidebar, width: clampWidth(width) });
    },
    setCollapsed(collapsed) {
      if (win.snapshot().sidebar.collapsed !== collapsed) setSidebar({ ...win.snapshot().sidebar, collapsed });
    },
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

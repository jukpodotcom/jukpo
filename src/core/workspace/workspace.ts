/**
 * The workspace/ folder owns the one store the window draws (this module), the
 * route and where it goes when its Space is gone (route), where the learner was
 * in each Space this session (places), and where the window finds itself again
 * at launch (reopen). The window always starts on Home.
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
import type { BridgeView, LearningRecord, Reading, SpaceBridge, SpaceEntry } from "../record/record";
import { openRecord, writeRefusal } from "../record/record";
import { RESCUED_FOLDER, rescueNotes } from "../notes/rescued";
import { stillReadWords } from "./still-read";
import { createStrandedWatch } from "../record/stranded";
import { recovered, spaceIn, type Route, type SettingsSection } from "./route";
import { searchItems, type SearchItem, type SearchTarget } from "../spaces/search";
import { addFolder, deleteFolder, dropOnto, forgetSpaces, moveTo, pick, renameFolder, reveal, setOpen, type DropTarget, type Entry, type Folder, type PickerRow } from "../sidebar/folders";
import { orderSpaces, type SortId } from "../sidebar/order";
import { clampWidth, DEFAULT_SIDEBAR, inSidebarOrder, parseSidebar, rows, serializeSidebar, withFolders, type Sidebar } from "../sidebar/store";
import type { Port } from "../port";

/**
 * A Space in the Archive. `unarchivable` is false for one deleted before the Archive existed (that delete is final): it can
 * only be deleted forever. A Space another Space still reads (it was split or merged into it) is not listed.
 */
export interface ArchivedSpace {
  readonly entry: SpaceEntry;
  /** Whole days since it was archived, as of when the list was drawn: 0 is "today". */
  readonly daysAgo: number;
  readonly unarchivable: boolean;
}

/** What is being renamed in place, if anything. */
type Editing = { readonly kind: "space"; readonly id: SpaceId } | { readonly kind: "folder"; readonly id: FolderId } | null;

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

export interface Snapshot {
  readonly status: "loading" | "ready" | "failed";
  /** Why the record did not open, for "failed"; safe to show. */
  readonly problem: string | null;
  readonly readOnly: boolean;
  /** The live Spaces, in the sidebar's sort (one being deleted, still undoable, left out). */
  readonly spaces: readonly SpaceEntry[];
  /** The Archive: the archived Spaces, the most recently archived first. */
  readonly archive: readonly ArchivedSpace[];
  /** A Space just archived, still undoable for `seconds`; null if none. */
  readonly pendingArchive: { readonly id: SpaceId; readonly title: string; readonly seconds: number } | null;
  readonly sidebar: Sidebar;
  /** What the sidebar draws, top to bottom: folders and the Spaces in them that are open, then the Spaces in no folder. */
  readonly rows: readonly Entry<SpaceEntry>[];
  readonly appearance: Appearance;
  readonly route: Route;
  readonly settingsSection: SettingsSection;
  readonly editing: Editing;
  /** The notes panel beside a Space's pages is open, not only its rail (remembered on this device). */
  readonly notesOpen: boolean;
  /** Its width in CSS px, within `PANEL_WIDTH` (remembered on this device). */
  readonly notesWidth: number;
  /** All notes' first-visit line is still to be shown (until dismissed, remembered on this device). */
  readonly notesPageHint: boolean;
  /** A move of the record that failed at this start and was left undone, for Home to say once (with a way to Storage); null if none or dismissed. */
  readonly moveNotice: string | null;
  /** Bumped every time the record is read again: what a screen that shows a Space or Home reads again for. (Work in progress does not bump it.) */
  readonly revision: number;
  /** Something that went wrong, to say once; cleared by `dismissNotice` or the next action. */
  readonly notice: string | null;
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

/** What is held; the Spaces and rows of a snapshot are worked out from it. */
type Parts = Omit<Snapshot, "spaces" | "rows" | "archive">;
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
  let record: LearningRecord | null = null;
  /** The record's reading whose Space list is shown: what the screens are drawn from. Null before the first. */
  let reading: Reading | null = null;
  /** Every Space of the reading shown, whatever its status. */
  const listed = (): readonly SpaceEntry[] => reading?.spaces ?? [];
  /** A reading made before the first is shown, shared by every screen that asks meanwhile; dropped once a reading is shown, or if it fails. */
  let pending: Promise<Reading> | null = null;
  /** The reading shown, or (before the first is) the one being made now. */
  const lastReading = async (r: LearningRecord): Promise<Reading> =>
    reading ??
    (pending ??= r.read().catch((e: unknown) => {
      pending = null;
      throw e;
    }));
  let lastSeen = "";
  /** The record's change token at the last read, without the minute: null before the first. */
  let lastToken: string | null = null;
  let rules: Rules = DEFAULT_RULES;
  const lessons = createLessons({
    modelWork: models.work, teaching: createTeaching(models.asking), record: () => record, rules: () => rules, now: () => port.clock.now(), changed: () => read(),
    // A lesson cache that cannot be read starts empty: what it kept is only a guess at what to prepare.
    memory: { read: () => port.device.readText(DEVICE_FILES.lessons).catch(() => null), write: (text) => port.device.writeText(DEVICE_FILES.lessons, text) },
  });
  // When lesson work is asked for outside an idea's session: a Space opened, the record changed, the start, an area written, a split.
  const lessonWork = createLessonWork(lessons);
  // What this device keeps for an erased Space, each owner's files, forgotten once each per session; a failure is said once.
  const forgetLeftovers = forgetOnce(
    (gone) => (record ? removeAll([notesDevice.forgetSpaces(gone), forgetSpaceDrafts(port.device, gone), record.forgetKeptAside(gone)]) : Promise.resolve()),
    (e) => fail(e),
  );
  const grader = createGrader({ record: () => record, models: models.asking, rules: () => rules, shown: () => spaceIn(state.route) });
  const drafting = createDrafting(models.asking);
  const splits = createSplits({
    drafting,
    record: () => record,
    device: port.device,
    now: () => port.clock.now(),
    utcOffset: (at) => port.clock.utcOffset(at),
    changed: () => read(),
    regenerate: (space, ideas) => lessonWork.ideasChanged(space, ideas),
    // A Space split may put its new Spaces in a folder named for the old one.
    folder: (name, spaces) => {
      const id = makeFolderId();
      setSidebar(withFolders(state.sidebar, (f) => spaces.reduce((next, s) => moveTo(next, s, id), addFolder(f, id, name))));
    },
  });
  const spaceWork = createSpaceWork({ modelSettings: models.settings, modelWork: models.work, drafting, random: port.random, record: () => record, changed: () => read(), areaWritten: (space, area) => lessonWork.areaWritten(space, area), shown: () => spaceIn(state.route) });
  // The model's reading of an answer is an event like any other: the screens read the record again when a batch is over.
  grader.subscribe(() => {
    // A read that fails leaves the screens as they were; the next change reads again.
    if (!grader.state().grading) void read().catch(() => undefined);
  });
  /** The 30-minute rule, asked of this device's reads in the window the rules name. */
  const readNow = (space: SpaceId, idea: IdeaId): Recent | null => readLately(notesDevice.get().reads, space, idea, port.clock.now(), rules.notesMinutes * 60_000);
  const tutor = createTutor(models.asking, async (space, idea) => (record ? readContext(record.space(space), idea) : null), () => port.clock.now());
  const study = createStudy({
    record: () => record, rules: () => rules, now: () => port.clock.now(), random: port.random, device: port.device, lessons, splits: { propose: (s, o) => splits.propose(s, o), busy: () => { const phase = splits.state().proposal?.phase; return phase === "drafting" || phase === "writing"; } },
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
    changed: () => read(),
  });
  const sittings = createSittings({
    record: () => record, reading: async () => (record ? lastReading(record) : null), rules: () => record?.rules ?? DEFAULT_RULES, now: () => port.clock.now(), utcOffset: (at) => port.clock.utcOffset(at), random: port.random, device: port.device, study,
    ensureOverview: (space) => spaceWork.ensureOverview(space),
    grading: grader,
  });
  const stranded = createStrandedWatch();
  /** Spaces whose archiving is being written: out of every list, as while held, until the read after the write. */
  const archiving = new Set<SpaceId>();
  const hiddenBy = (held: Snapshot["pendingArchive"]) => (id: SpaceId) => id === held?.id || archiving.has(id);
  /** Archivings asked so far: the latest one asked is the one held for Undo. */
  let archiveAsks = 0;
  let parts: Parts = { status: "loading", problem: null, readOnly: false, pendingArchive: null, sidebar: DEFAULT_SIDEBAR, appearance: parseAppearance(null), route: { page: "home" }, settingsSection: "appearance", editing: null, notesOpen: DEFAULT_NOTES.panelOpen, notesWidth: DEFAULT_NOTES.panelWidth, notesPageHint: !DEFAULT_NOTES.pageHintDismissed, moveNotice: null, revision: 0, notice: null };
  let state: Snapshot = build(parts, []);
  const listeners = new Set<() => void>();
  const notesDevice = createNotesDevice(port.device, () => port.clock.now(), (e) => set({ notice: learnerMessage(e) }), () => rules.notesMinutes * 60_000);
  // A note opened or closed changes what an answer counts for: the question on the idea page says so at once.
  // A notebook lists its notes from the reading shown (its Space's logs are not read again for them; the note files are listed fresh).
  /** Every Space's title as last listed: what a Space that went is called when its unsaved notes are rescued. */
  const titles = new Map<SpaceId, string>();
  const notebooks = createNotebooks({
    record: () => record,
    notes: async (space) => (record ? (await lastReading(record)).notes(space) : []),
    device: notesDevice,
    now: () => port.clock.now(),
    readsChanged: () => void study.retag(),
    // What was typed in a Space that sync took away is not lost with it, and the learner is told once. The file is named for
    // the learner's day, as Home and History say it.
    rescue: {
      keep: async (id, drafts) => void (await rescueNotes(port.record, titles.get(id) ?? "", drafts, dayAt(port.clock.now()))),
      kept: (id) => set({ notice: `Your unsaved note for “${titles.get(id) ?? "a Space"}” was saved to ${RESCUED_FOLDER}.` }),
      notKept: (id) => set({ notice: `Your unsaved note for “${titles.get(id) ?? "a Space"}” could not be saved to ${RESCUED_FOLDER} yet. It is kept on this device and tried again at the next start.` }),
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
    const route = state.route;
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
  let writes: Promise<void> = Promise.resolve();
  let starting: Promise<void> | null = null;

  /** The snapshot for these parts: the Spaces sorted, the rows drawn. */
  function build(parts: Parts, entries: readonly SpaceEntry[]): Snapshot {
    const spaces = orderSpaces(shownOf(entries, hiddenBy(parts.pendingArchive)), parts.sidebar.sort);
    const now = port.clock.now();
    const archive = entries
      .filter((s) => (s.status === "archived" || s.status === "deleted") && s.archivedAt !== null && !s.stillRead)
      .map((entry) => {
        const daysAgo = Math.max(0, Math.floor((now - entry.archivedAt!) / DAY));
        return { entry, daysAgo, unarchivable: entry.status === "archived" };
      })
      .sort((a, b) => b.entry.archivedAt! - a.entry.archivedAt! || (a.entry.id < b.entry.id ? -1 : 1));
    return { ...parts, spaces, rows: rows(spaces, parts.sidebar), archive };
  }

  function set(change: Partial<Parts>): void {
    parts = { ...parts, ...change };
    state = build(parts, listed());
    for (const l of listeners) l();
  }

  const fail = (e: unknown) => set({ notice: learnerMessage(e) });

  /** The learner's day at `at`: "2026-11-22". */
  const dayAt = (at: number): string => dayOf(at, port.clock.utcOffset(at));

  /** Writes a device file after the writes before it; a failure is a notice. */
  function persist(path: string, text: string): void {
    writes = writes.then(() => port.device.writeText(path, text)).catch(fail);
  }

  // ---- where the learner was in each Space (places.ts): kept as the page, the idea session and the sitting change, for this session only.
  const places = createPlaces();
  const keepPlace = (): void => places.keep(state.route, study.state(), sittings.state());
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
    const changed = sidebar !== state.sidebar;
    set({ sidebar, ...change });
    if (changed) persist(SIDEBAR, serializeSidebar(sidebar));
  }

  const folders = () => state.sidebar.folders;
  const makeFolderId = (): FolderId => newId("f", port.random);

  /** What search goes through: the live Spaces in the sidebar's order, closed folders included (a Space in a closed folder is just as findable). */
  const searchOrder = (): SpaceEntry[] => inSidebarOrder(state.spaces, state.sidebar);

  /**
   * What All notes holds, and so what exporting everything writes: the live Spaces of one reading, in search's order, without
   * one held for archive's Undo. One list, so the page's "Everything" is what it exports.
   */
  const notesOrder = async (r: LearningRecord) => {
    const pass = await lastReading(r);
    const shown = new Set(shownOf(pass.spaces, hiddenBy(state.pendingArchive)).map((s) => s.id));
    return { pass, entries: searchOrder().filter((e) => shown.has(e.id)) };
  };

  /** Reads begun, and the latest of them whose Space list is shown. */
  let readsBegun = 0;
  let readShown = 0;

  /**
   * Reads the Space list, and moves off a selection that is gone. A deleted Space's folder entry is left: `arrange` ignores it, and
   * it is right again if the Space comes back by sync. One reading is one update (`reconcile`): the list, its change token, where
   * the route goes, the sidebar without the Spaces erased and anything to say are published in one `set`, after the last read, and
   * what follows from them runs after that, so no snapshot shows a list without its route. A read overtaken by a later one that is
   * already shown publishes no list (what it read is older), so it can neither send the learner Home from a Space the later one
   * found nor forget what this device keeps for that Space.
   */
  async function read(force = true): Promise<void> {
    if (!record) return;
    const mine = ++readsBegun;
    // What another device erased goes here too, before anything is listed; then what this device keeps for it (and for one erased
    // here), for the Spaces the record says may be forgotten. Not waited for: a removal that fails or hangs never holds up the list.
    const swept = await record.sweep();
    // Unsaved notes are rescued, not forgotten (notebooks.ts: a Space erased here took them with it already).
    void notebooks.rescueStashes(swept.forgettable);
    void forgetLeftovers(swept.forgettable);
    // The token and the list are of one moment (one reading), so a change can never look old.
    const pass = await record.read();
    // From here to `set`, nothing waits.
    const sidebar = withFolders(state.sidebar, (f) => forgetSpaces(f, swept.forgettable));
    if (mine < readShown) {
      // A read asked for by a change outside the token (a dismissed offer) still has the pages read again.
      setSidebar(sidebar, force ? { revision: state.revision + 1 } : {});
      return;
    }
    readShown = mine;
    const { change, after } = reconcile(pass, swept.erased.size > 0, force);
    reading = pass;
    pending = null;
    setSidebar(sidebar, change);
    after();
  }

  /**
   * What one reading changes, worked out against the window as it is now and publishing nothing: `change` is all the snapshot
   * takes from it (the list is the reading's), and `after` is what follows from it, for once it is shown.
   */
  function reconcile(pass: Reading, erased: boolean, force: boolean): { change: Partial<Parts>; after: () => void } {
    const { token, spaces: all } = pass;
    const before = new Set(listed().filter((s) => s.status === "live").map((s) => s.id));
    for (const s of listed()) titles.set(s.id, s.title);
    const live = new Set(all.filter((s) => s.status === "live").map((s) => s.id));
    const strandedNow = stranded.check(all, erased, port.clock.now());
    // A re-read that finds nothing new (the window gaining the focus) leaves `revision` alone, so no screen reads its Space again for it.
    // What time decides (ready, worth revisiting, remembered for) changes with the minute, so a new minute counts as new.
    // Only where marks are drawn (not Settings).
    const minute = state.route.page === "settings" ? "" : `@${Math.floor(port.clock.now() / 60_000)}`;
    const seen = `${token}${minute}`;
    const same = seen === lastSeen && state.status === "ready";
    lastSeen = seen;
    const changed = lastToken !== null && token !== lastToken;
    lastToken = token;
    // Asked of the route as it is now: a person who went somewhere while the record was being read must not be sent Home by a route read before they moved.
    const from = state.route;
    const to = recovered(from, (s) => !live.has(s) || hiddenBy(state.pendingArchive)(s));
    const change: Partial<Parts> = {
      ...(to ? { route: to } : {}),
      status: "ready",
      ...(force || !same ? { revision: state.revision + 1 } : {}),
      ...(strandedNow ? { notice: "Some answers in your record belong to a Space whose beginning was deleted forever on another device. They are kept in its folder, not shown." } : {}),
    };
    const after = () => {
      // A Space that sync took away (or another window deleted) takes with it its drafts, what its page remembered, and its notebook.
      for (const s of all) if (s.status !== "live") forgetDrafts(s.id);
      for (const id of before) if (!all.some((s) => s.id === id)) forgetDrafts(id);
      spaceViews.keepSpaces([...live]);
      notebooks.keepSpaces(live);
      // The record changed (by sync, or here): the Space that was on screen may owe lesson work (a report from another device, say).
      if (changed) {
        const on = spaceIn(from);
        if (on) lessonWork.recordChanged(on);
        void study.recordChanged();
      }
      if (!to) return;
      moved(from);
      if (sittings.state()) void sittings.leave();
      if (study.state()) void study.leave();
    };
    return { change, after };
  }

  /**
   * What this device keeps for Spaces erased here (their folder entries, kept-aside lines, unsaved notes, unsent answers), given
   * only the Spaces the record says may be forgotten. Never rejects: a failure is a notice, once per Space.
   */
  function forgetErased(gone: ReadonlySet<string>): Promise<void> {
    setSidebar(withFolders(state.sidebar, (f) => forgetSpaces(f, gone)));
    return forgetLeftovers(gone);
  }

  /** A Space that is going, or gone: the drafts under way in it end, so nothing they were doing is written to it. */
  function forgetDrafts(id: SpaceId): void {
    spaceWork.forgetSpace(id);
    lessons.forgetSpace(id);
  }

  async function act(run: (r: LearningRecord) => Promise<void>): Promise<void> {
    if (!record) return;
    try {
      set({ notice: null });
      await run(record);
      await read();
    } catch (e) {
      fail(e);
    }
  }

  /** Writes the delete that was waiting for its undo time to pass, if there is one. */
  async function commitArchive(): Promise<void> {
    const pending = state.pendingArchive;
    if (!pending) return;
    archiving.add(pending.id);
    set({ pendingArchive: null });
    await writeArchive(pending.id);
  }

  /** Writes a Space's archiving; it stays out of the lists meanwhile, and comes back only if the write failed. */
  async function writeArchive(id: SpaceId): Promise<void> {
    archiving.add(id);
    // Drafts under way in it are ended first: nothing they were doing may be written to a Space that is going.
    forgetDrafts(id);
    await act((r) => r.archiveSpace(id));
    archiving.delete(id);
    set({});
  }

  /** Starts once: a second call (a remounted window) waits for the first. */
  async function begin(): Promise<void> {
    // A sidebar, appearance or rules file that cannot be read is the default: nothing the learner wrote is lost by showing it.
    const sidebar = parseSidebar(await port.device.readText(SIDEBAR).catch(() => null));
    const appearance = parseAppearance(await port.device.readText(APPEARANCE).catch(() => null));
    // The rules come first: the device's reads are kept for the window they name.
    rules = parseRules(await port.device.readText(DEVICE_FILES.rules).catch(() => null));
    await notesDevice.load();
    set({ sidebar, appearance, notesOpen: notesDevice.get().panelOpen, notesWidth: notesDevice.get().panelWidth, notesPageHint: !notesDevice.get().pageHintDismissed });
    // Reading it is optional: a shell that cannot say changes nothing.
    const moveNotice = await port.shell.storage().then((s) => s.notice, () => null);
    set({ moveNotice });
    await splits.load();
    try {
      record = await openRecord(port);
      set({ readOnly: record.readOnly });
      // Typed answers an earlier run left waiting for the model's reading.
      void grader.flush();
      await read();
    } catch (e) {
      set({ status: "failed", problem: learnerMessage(e) });
    }
  }

  // The window asks before it goes: what was typed is saved first, and a delete still undoable is written.
  port.window.beforeClose(async () => {
    await Promise.all([notebooks.flush(), commitArchive()]);
    await writes;
  });
  study.subscribe(keepPlace);
  sittings.subscribe(keepPlace);

  function setNotesOpen(open: boolean): void {
    if (state.notesOpen === open) return;
    set({ notesOpen: open });
    notesDevice.update((d) => ({ ...d, panelOpen: open }));
  }

  function setNotesWidth(px: number): void {
    const notesWidth = panelWidth(px);
    if (state.notesWidth === notesWidth) return;
    set({ notesWidth });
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
    set({ notice: null });
    const started = await sittings.begin(options, (space) => go({ page: "sitting", space }));
    if (!started) set({ notice: "Nothing is ready to study yet. Open an idea to begin." });
  }

  /**
   * Whatever moved the window (a visit, or sync recovering it to Home), once the route is published: the lesson work learns which Space is
   * now on screen, and which was, and a tutor's reply off screen stops being read. Every route change runs it, so none can skip one.
   */
  function moved(from: Route): void {
    lessonWork.opened(spaceIn(state.route), spaceIn(from));
    showTutor();
  }

  /** The idea session being opened by the last visit, for an entry that goes on from it. */
  let opening: Promise<void> = Promise.resolve();

  /** Where the learner asked to go; going into a Space from outside it returns to where they were in it (places.ts). */
  function go(route: Route): void {
    const place = places.entering(route, state.route);
    if (place && route.page === "space") {
      moves++;
      void enter(route.space, place);
    } else visit(route);
  }

  /** Shows `route`, as it is. */
  function visit(route: Route): void {
    const from = state.route;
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
    setSidebar(opened ? withFolders(state.sidebar, (f) => reveal(f, opened)) : state.sidebar, { route, editing: null });
    // A reply belongs to the idea it was asked about: it goes on, and is on screen again when the learner is back on that idea.
    moved(from);
    keepPlace();
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    start() {
      starting ??= begin();
      return starting;
    },
    async refresh() {
      study.beat();
      if (tutorShown) tutorRead(tutorShown, true);
      try {
        await read(false);
        // Notes are files another device may have changed: the record's change token does not cover them.
        await notebooks.refresh();
      } catch (e) {
        fail(e);
      }
    },

    go,
    setSettingsSection(settingsSection) {
      set({ settingsSection });
    },
    open(target) {
      if (target.note !== undefined) {
        // Shown on All notes (which shows it as the learner's choice); its Space's folder unfolds as for any result.
        setSidebar(withFolders(state.sidebar, (f) => reveal(f, target.space)));
        go({ page: "notes", open: { space: target.space, note: target.note } });
        return;
      }
      go({ page: "space", space: target.space, ...(target.area ? { area: target.area } : {}), ...(target.idea ? { idea: target.idea } : {}) });
    },
    async searchIndex() {
      if (!record) return [];
      const pass = await lastReading(record);
      return searchItems(await Promise.all(searchOrder().map((s) => pass.state(s.id))), folders());
    },
    async searchNotes() {
      if (!record) return [];
      const pass = await lastReading(record);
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
      if (!record) return null;
      const pass = await lastReading(record);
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
      if (!record) return;
      setNotesOpen(true);
      await notebooks.get(space).add(idea);
    },
    async removeHighlight(space, highlight) {
      if (!record) return;
      try {
        await record.space(space).unhighlight(highlight);
        await read();
      } catch (e) {
        set({ notice: learnerMessage(e) });
      }
    },
    async exportNotes(scope) {
      if (!record) return null;
      const r = record;
      try {
        set({ notice: null });
        const spaces = scope === "everything" ? (await notesOrder(r)).entries.map((s) => s.id) : [scope.space];
        // What was typed is written first, so the files are what the learner sees; the notes are read from the record after. Text
        // that could not be written (changed elsewhere, a failed save) in a note this export takes stops it: the files would not hold it.
        const unsaved = (await notebooks.saveAll(spaces)).filter((u) => scope === "everything" || scope.note === undefined || u.key === scope.note);
        if (unsaved.length > 0) {
          set({ notice: unsavedNotice(unsaved.map((u) => u.title)) });
          return null;
        }
        const out = scope === "everything" ? exportEverything(await Promise.all(spaces.map((s) => readExported(r.space(s))))) : exportSpace(await readExported(r.space(scope.space)), scope.note);
        if (!out) {
          set({ notice: NOTE_GONE });
          return null;
        }
        return await port.shell.exportNotes(out.folder, out.files);
      } catch (e) {
        set({ notice: exportNotice(e) });
        return null;
      }
    },
    recentRead: (space, idea) => readNow(space, idea),
    readsHint: () => hintText(rules.notesMinutes),
    async readHistory(id) {
      const today = dayAt(port.clock.now());
      const shown = [...listed().filter((s) => s.status === "live"), ...state.archive.map((t) => t.entry)].filter((e) => id === null || e.id === id);
      const spaces = new Map(shown.map((e) => [e.id, { title: e.title, icon: e.icon, colour: e.colour }] as const));
      if (!record) return { entries: [], spaces, today };
      const r = record;
      const lists = await Promise.all((id === null ? [...spaces.keys()] : [id]).map((s) => r.space(s).history().catch(() => [])));
      return { entries: lists.flat(), spaces, today };
    },
    async readActivity(id) {
      return record ? (await lastReading(record)).activity(id) : [];
    },
    async readOverview(id) {
      // An overview that cannot be read is no overview: the page offers to write it.
      return record ? record.space(id).overview().catch(() => null) : null;
    },
    async readHome() {
      const now = port.clock.now();
      const today = dayAt(now);
      if (!record) return { spaces: [], bridges: [], activity: [], today };
      const pass = await lastReading(record);
      const states = await spaceReads(pass, record.rules, shownOf(pass.spaces, hiddenBy(state.pendingArchive)), now);
      const when = (e: SpaceEntry) => e.lastActivity ?? e.created ?? 0;
      states.sort((a, b) => when(b.entry) - when(a.entry) || (a.entry.id < b.entry.id ? -1 : 1));
      // A bridge into a Space held for Undo would lead nowhere: only bridges between the Spaces shown.
      const shown = new Set(states.flatMap((s) => s.state.areas.flatMap((a) => a.ideas.map((i) => i.id as string))));
      const bridges = (await pass.bridges()).filter((b) => shown.has(b.ends[0]) && shown.has(b.ends[1]));
      return { spaces: states, bridges, activity: await pass.activity(), today };
    },
    async readNotesPage() {
      // The page lists the Spaces in the sidebar's order, which is known only once the window has read them.
      if (state.status === "loading") return null;
      if (!record) return { spaces: [] };
      const { pass, entries } = await notesOrder(record);
      return { spaces: await spaceReads(pass, record.rules, entries, port.clock.now()) };
    },
    dismissNotesPageHint() {
      if (!state.notesPageHint) return;
      set({ notesPageHint: false });
      notesDevice.update((d) => ({ ...d, pageHintDismissed: true }));
    },
    async recall(space, idea) {
      visit({ page: "idea", space, idea });
      const here = moves;
      await opening;
      if (moves === here) await study.practice();
    },
    async setBridge(bridge, change) {
      await act((r) => r.setBridge(bridge, change));
    },
    async setStyle(id, style) {
      await act((r) => r.space(id).set(id, style));
    },
    async renameSpace(id, title) {
      const text = title.trim();
      set({ editing: null });
      if (!text || state.spaces.find((s) => s.id === id)?.title === text) return;
      await act((r) => r.space(id).set(id, { title: text }));
    },
    async archiveSpace(id) {
      const entry = listed().find((s) => s.id === id && s.status === "live");
      if (!record || !entry) return;
      const refused = writeRefusal(record.readOnly, entry, "archive");
      if (refused) return set({ notice: learnerMessage(refused) });
      // It leaves every list at once (Home and the pages read again: `revision`), and its route with it.
      const ask = ++archiveAsks;
      archiving.add(id);
      const to = recovered(state.route, (s) => s === id);
      if (to) go(to);
      set({ notice: null, revision: state.revision + 1 });
      // One hold at a time, and its Undo is the latest archiving asked: what was held (or came to be held while an earlier one was
      // written) is written first; an archiving overtaken meanwhile by a newer one is written as a second archiving writes the first.
      while (state.pendingArchive && ask === archiveAsks) await commitArchive();
      if (ask !== archiveAsks) return writeArchive(id);
      archiving.delete(id);
      set({ pendingArchive: { id, title: entry.title, seconds: rules.undoSeconds } });
    },
    undoArchive() {
      if (state.pendingArchive) set({ pendingArchive: null, revision: state.revision + 1 });
    },
    commitArchive,
    async unarchiveSpace(id) {
      await act((r) => r.unarchiveSpace(id));
    },
    async eraseSpace(id) {
      await act(async (r) => {
        // What this device keeps for the erased Spaces goes with them, not at the read after: a crash between leaves nothing behind.
        const going = await r.eraseSpace(id).catch((e: unknown) => {
          throw stillReadWords(e, id, (sid) => listed().find((s) => s.id === sid)?.title);
        });
        await notebooks.discard(new Set(going));
        await forgetErased(new Set(going));
      });
    },

    createFolder() {
      const id = makeFolderId();
      setSidebar(withFolders(state.sidebar, (f) => addFolder(f, id)), { editing: { kind: "folder", id }, notice: null });
    },
    renameFolder(id, title) {
      setSidebar(withFolders(state.sidebar, (f) => renameFolder(f, id, title)), { editing: null });
    },
    deleteFolder(id) {
      setSidebar(withFolders(state.sidebar, (f) => deleteFolder(f, id)));
    },
    toggleFolder(id) {
      const open = folders().folders.find((f: Folder) => f.id === id)?.open ?? true;
      setSidebar(withFolders(state.sidebar, (f) => setOpen(f, id, !open)));
    },
    edit(editing) {
      set({ editing });
    },

    drop(space, onto) {
      setSidebar(withFolders(state.sidebar, (f) => dropOnto(f, space, onto)));
    },
    moveTo(space, row) {
      const picked = pick(folders(), space, row, makeFolderId);
      setSidebar(withFolders(state.sidebar, () => picked.state), picked.rename ? { editing: { kind: "folder", id: picked.rename } } : {});
    },

    setSort(sort) {
      setSidebar({ ...state.sidebar, sort });
    },
    setWidth(width) {
      setSidebar({ ...state.sidebar, width: clampWidth(width) });
    },
    setCollapsed(collapsed) {
      if (state.sidebar.collapsed !== collapsed) setSidebar({ ...state.sidebar, collapsed });
    },
    setAppearance(change) {
      const appearance = { ...state.appearance, ...change };
      set({ appearance });
      persist(APPEARANCE, serializeAppearance(appearance));
    },
    dismissMoveNotice() {
      set({ moveNotice: null });
    },
    dismissNotice() {
      set({ notice: null });
    },
  };
}

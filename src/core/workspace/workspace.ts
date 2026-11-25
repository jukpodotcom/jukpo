/**
 * The workspace/ folder owns the one store the window draws (this module), the
 * route and where it goes when its Space is gone (route), and where the window
 * finds itself again at launch (reopen).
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
 *   a changed record may owe (study/lesson-work) and where the route goes (route);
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
import { exportNotes, exportNotice } from "../notes/export";
import type { Notebook } from "../notes/notebook";
import { createNotebooks } from "../notes/notebooks";
import { createSpaceViews, type SpaceViews } from "../spaces/space-view";
import { createNotesDevice, DEFAULT_NOTES, panelWidth } from "../notes/notes-device";
import { cardsKey, hintMode, hintText, ideaKey, recentRead, setShown, spaceKey, tutorKey, type Recent } from "../notes/reads";
import { createModels, type Models } from "../models/models";
import { TASKS } from "../tasks";
import { forgetSpaceDrafts } from "../grading/draft";
import { forgetOnce, removeAll } from "../device/forget-once";
import { DEFAULT_RULES, parseRules, type Rules } from "../learning/rules";
import { DEVICE_FILES } from "../device/device-files";
import { landing, NOWHERE, parseWhere, serializeWhere, stepOf, type Where } from "./reopen";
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
import type { SpaceState } from "../record/replay";
import { learningOf, type SpaceLearning } from "../learning";
import { parseAppearance, serializeAppearance, type Appearance } from "../device/appearance";
import { newId, type AreaId, type BridgeId, type EventId, type FolderId, type IdeaId, type SpaceId } from "../ids";
import { learnerMessage } from "../learner-message";
import type { BridgeView, LearningRecord, SpaceBridge, SpaceEntry } from "../record/record";
import { openRecord } from "../record/record";
import { RESCUED_FOLDER, rescueNotes } from "../notes/rescued";
import { stillReadWords } from "./still-read";
import { createStrandedWatch } from "../record/stranded";
import { recovered, spaceIn, type Route, type SettingsSection } from "./route";
import { searchItems, type SearchItem, type SearchTarget } from "../spaces/search";
import { addFolder, arrange, deleteFolder, dropOnto, forgetSpaces, moveTo, pick, renameFolder, reveal, setOpen, type DropTarget, type Entry, type Folder, type PickerRow } from "../sidebar/folders";
import { orderSpaces, type SortId } from "../sidebar/order";
import { clampWidth, DEFAULT_SIDEBAR, parseSidebar, serializeSidebar, type Sidebar } from "../sidebar/store";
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
export type Editing = { readonly kind: "space"; readonly id: SpaceId } | { readonly kind: "folder"; readonly id: FolderId } | null;

/** A Space's page: its state, and its bridges to ideas in other Spaces (dismissed ones included, so they can be shown as dismissed). */
export interface SpaceView {
  readonly state: SpaceState;
  /** How its ideas stand as of the minute it was read (learning/). */
  readonly learning: SpaceLearning;
  readonly bridges: readonly SpaceBridge[];
  /** Splits and merges the Space is offered now (offers dismissed in the last 30 days left out); see splits.ts. */
  readonly offers: readonly Offer[];
}

/** Home: every live Space, the one most recently worked in first, with the bridges and the days that had answers or changes. */
export interface HomeView {
  readonly spaces: readonly { readonly entry: SpaceEntry; readonly state: SpaceState; readonly learning: SpaceLearning }[];
  readonly bridges: readonly BridgeView[];
  readonly activity: readonly ActivityDay[];
  /** Today, for the person using it: "2026-11-22". */
  readonly today: string;
}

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
  /** Goes to what a search result is, and unfolds its Space's folder. */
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
  /** Start: begins a sitting (in `options.space`, else the Space with the most at risk) and goes to it; a notice if nothing is there to do. */
  startSitting(options: BeginOptions): Promise<void>;
  /** "Explain it simpler" and "Ask anything" on the idea being studied: see tutor/index.ts. */
  readonly tutor: Tutor;
  /** A Space as its page shows it, and its History, read now. */
  readSpace(id: SpaceId): Promise<SpaceView>;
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
  /** Writes the Space's notes as Markdown files into a folder the learner picks; where they went, or null if they cancelled or it failed (then `notice` says). */
  exportNotes(space: SpaceId): Promise<string | null>;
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
const WHERE = DEVICE_FILES.where;

/** `models` is shared with Settings, so both see the same task settings and a refusal is heard where Settings listens. */
export function createWorkspace(port: Port, models: Models = createModels(port.models, TASKS, port.device)): Workspace {
  let record: LearningRecord | null = null;
  let all: SpaceEntry[] = [];
  let lastSeen = "";
  /** The record's change token at the last read, without the minute: null before the first. */
  let lastToken: string | null = null;
  let rules: Rules = DEFAULT_RULES;
  const lessons = createLessons({
    models, teaching: createTeaching(models), record: () => record, rules: () => rules, now: () => port.clock.now(), changed: () => read(),
    memory: { read: () => port.device.readText(DEVICE_FILES.lessons).catch(() => null), write: (text) => port.device.writeText(DEVICE_FILES.lessons, text) },
  });
  // When lesson work is asked for outside an idea's session: a Space opened, the record changed, the start, an area written, a split.
  const lessonWork = createLessonWork(lessons);
  // What this device keeps for an erased Space, each owner's files, forgotten once each per session; a failure is said once.
  const forgetLeftovers = forgetOnce(
    (gone) => (record ? removeAll([notesDevice.forgetSpaces(gone), forgetSpaceDrafts(port.device, gone), record.forgetKeptAside(gone)]) : Promise.resolve()),
    (e) => fail(e),
  );
  const grader = createGrader({ record: () => record, models, rules: () => rules, shown: () => spaceIn(state.route) });
  const drafting = createDrafting(models);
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
      let next = addFolder(state.sidebar.folders, id, name);
      for (const s of spaces) next = moveTo(next, s, id);
      setSidebar({ ...state.sidebar, folders: next });
    },
  });
  const spaceWork = createSpaceWork({ models, drafting, random: port.random, record: () => record, changed: () => read(), areaWritten: (space, area) => lessonWork.areaWritten(space, area), shown: () => spaceIn(state.route) });
  // The model's reading of an answer is an event like any other: the screens read the record again when a batch is over.
  grader.subscribe(() => {
    if (!grader.state().grading) void read().catch(() => undefined);
  });
  /** The 30-minute rule, asked in one place: the idea's cards, its note and the Space's notebook, in the window the rules name. */
  const readNow = (space: SpaceId, idea: IdeaId): Recent | null => recentRead(notesDevice.get().reads, [spaceKey(space), ideaKey(idea), cardsKey(idea), tutorKey(idea)], port.clock.now(), rules.notesMinutes * 60_000);
  const tutor = createTutor(models, async (space, idea) => (record ? readContext(record.space(space), idea) : null));
  const study = createStudy({
    record: () => record, rules: () => rules, now: () => port.clock.now(), random: port.random, device: port.device, lessons, splits: { propose: (s, o) => splits.propose(s, o), busy: () => { const phase = splits.state().proposal?.phase; return phase === "drafting" || phase === "writing"; } },
    grading: grader,
    reads: {
      // Shown again (the heartbeat) is not a new opening: the opening line counts once per opening.
      show(idea, ready) {
        const opening = notesDevice.get().reads[cardsKey(idea)]?.open !== true;
        const mode = hintMode(notesDevice.get().hintSeen, ready);
        notesDevice.update((d) => ({ ...d, reads: setShown(d.reads, cardsKey(idea), true, port.clock.now()), ...(opening && mode === "line" ? { hintSeen: d.hintSeen + 1 } : {}) }));
        return mode;
      },
      hide: (idea) => notesDevice.update((d) => ({ ...d, reads: setShown(d.reads, cardsKey(idea), false, port.clock.now()) })),
      recent: (space, idea) => readNow(space, idea),
    },
    noteStarted: (space) => void notebooks.refresh(space),
    changed: () => read(),
  });
  const sittings = createSittings({
    record: () => record, rules: () => record?.rules ?? DEFAULT_RULES, now: () => port.clock.now(), utcOffset: (at) => port.clock.utcOffset(at), random: port.random, device: port.device, study,
    ensureOverview: (space) => spaceWork.ensureOverview(space),
    grading: grader,
  });
  const stranded = createStrandedWatch();
  let parts: Parts = { status: "loading", problem: null, readOnly: false, pendingArchive: null, sidebar: DEFAULT_SIDEBAR, appearance: parseAppearance(null), route: { page: "home" }, settingsSection: "appearance", editing: null, notesOpen: DEFAULT_NOTES.panelOpen, notesWidth: DEFAULT_NOTES.panelWidth, moveNotice: null, revision: 0, notice: null };
  let state: Snapshot = build(parts, []);
  const listeners = new Set<() => void>();
  const notesDevice = createNotesDevice(port.device, () => port.clock.now(), (e) => set({ notice: learnerMessage(e) }), () => rules.notesMinutes * 60_000);
  // A note opened or closed changes what an answer counts for: the question on the idea page says so at once.
  const notebooks = createNotebooks({ record: () => record, device: notesDevice, now: () => port.clock.now(), readsChanged: () => void study.retag() });
  const spaceViews = createSpaceViews(notesDevice);
  // A tutor's reply on screen is the idea's material on screen: read until it goes (and kept current by each beat), like the lesson's cards.
  let tutorShown: IdeaId | null = null;
  const tutorRead = (idea: IdeaId, shown: boolean) => notesDevice.update((d) => ({ ...d, reads: setShown(d.reads, tutorKey(idea), shown, port.clock.now()) }));
  tutor.subscribe(() => {
    const reply = tutor.state();
    const idea = reply && reply.text !== "" ? reply.idea : null;
    if (idea === tutorShown) return;
    if (tutorShown) tutorRead(tutorShown, false);
    tutorShown = idea;
    if (idea) tutorRead(idea, true);
    void study.retag();
  });
  let writes: Promise<void> = Promise.resolve();
  let starting: Promise<void> | null = null;

  /** The snapshot for these parts: the Spaces sorted, the rows drawn. */
  function build(parts: Parts, entries: readonly SpaceEntry[]): Snapshot {
    const spaces = orderSpaces(entries.filter((s) => s.status === "live" && s.id !== parts.pendingArchive?.id), parts.sidebar.sort);
    const now = port.clock.now();
    const archive = entries
      .filter((s) => (s.status === "archived" || s.status === "deleted") && s.archivedAt !== null && !s.stillRead)
      .map((entry) => {
        const daysAgo = Math.max(0, Math.floor((now - entry.archivedAt!) / DAY));
        return { entry, daysAgo, unarchivable: entry.status === "archived" };
      })
      .sort((a, b) => b.entry.archivedAt! - a.entry.archivedAt! || (a.entry.id < b.entry.id ? -1 : 1));
    const rows = arrange(spaces, parts.sidebar.folders, parts.sidebar.sort).filter((e, _i, list) => {
      if (e.kind === "folder" || e.folder === null) return true;
      return list.some((f) => f.kind === "folder" && f.folder.id === e.folder && f.folder.open);
    });
    return { ...parts, spaces, rows, archive };
  }

  function set(change: Partial<Parts>): void {
    parts = { ...parts, ...change };
    state = build(parts, all);
    for (const l of listeners) l();
  }

  const fail = (e: unknown) => set({ notice: learnerMessage(e) });

  /** Writes a device file after the writes before it; a failure is a notice. */
  function persist(path: string, text: string): void {
    writes = writes.then(() => port.device.writeText(path, text)).catch(fail);
  }

  // ---- where to reopen (reopen.ts): the page and the idea's step, kept as they change; nothing is kept until the start has chosen where to land.
  let where: Where = NOWHERE;
  let remembering = false;
  const sameWhere = (a: Where, b: Where) => serializeWhere({ ...a, at: 0 }) === serializeWhere({ ...b, at: 0 });
  function remember(force = false): void {
    if (!remembering) return;
    const route = state.route;
    const was = where.route.page === "idea" && route.page === "idea" && where.route.idea === route.idea ? where : null;
    const studying = study.state();
    const here = route.page === "idea" && studying?.idea === route.idea ? studying : null;
    const next: Where = {
      route,
      settings: state.settingsSection,
      area: was?.area ?? null,
      step: here ? stepOf(here.step) : null,
      sitting: route.page === "sitting" ? { revisitsOnly: sittings.state()?.revisitsOnly ?? where.sitting?.revisitsOnly ?? false } : null,
      at: port.clock.now(),
    };
    if (!force && sameWhere(next, where)) return;
    where = next;
    persist(WHERE, serializeWhere(next));
    // An idea's area, so a split or merge that takes the idea away leaves the learner in its area.
    if (route.page === "idea" && next.area === null && record) {
      const { space, idea } = route;
      void record.space(space).state().then((st) => {
        const area = st.areas.find((a) => a.ideas.some((i) => i.id === idea))?.id;
        if (area && where.route.page === "idea" && where.route.idea === idea) {
          where = { ...where, area: area as AreaId };
          persist(WHERE, serializeWhere(where));
        }
      }, () => undefined);
    }
  }

  /** The start: lands where the learner left off (reopen.ts says where), before anything is drawn. Asks and answers nothing. */
  async function reopen(rec: LearningRecord): Promise<void> {
    try {
      // The window is drawn (as Home) while this runs: a learner who has already gone somewhere is not taken from it.
      const first = state.route;
      const moved = () => state.route !== first || spaceWork.state().newSpace.open;
      const saved = parseWhere(await port.device.readText(WHERE).catch(() => null));
      const route = saved.route;
      const live = route.page === "space" || route.page === "idea" || route.page === "sitting" ? (await rec.spaces()).some((e) => e.status === "live" && e.id === route.space) : false;
      const st = live && (route.page === "space" || route.page === "idea" || route.page === "sitting") ? await rec.space(route.space).state() : null;
      const known = (id: SpaceId) => (st && st.id === id && st.status === "live" ? { areas: st.areas.map((a) => ({ id: a.id, ideas: a.ideas.map((i) => i.id) })) } : null);
      const to = landing(saved, known, port.clock.now(), rules.reopenHours);
      if (moved()) {
        // Where the learner went is where they are.
      } else if (to.kind === "sitting") {
        set({ settingsSection: saved.settings });
        // Not through `startSitting`: a learner who has moved meanwhile is not taken to the sitting's page, and the sitting is let go
        // at once (it can be started again from its Space or Home). One who has not is taken there as soon as it is under way;
        // leaving it from there ends it (`go`).
        let followed = false;
        const started = await sittings.begin({ space: to.space, revisitsOnly: to.revisitsOnly }, (space) => {
          if (moved()) return void sittings.leave();
          followed = true;
          go({ page: "sitting", space });
        });
        if (!followed && !moved() && !(started && sittings.state())) go({ page: "space", space: to.space });
      } else if (to.kind === "ended") {
        go({ page: "space", space: to.space });
        set({ notice: "Your sitting ended when Jukpo closed. Start another from here when you are ready." });
      } else {
        set({ settingsSection: to.settings });
        if (to.route.page !== "home") go(to.route);
        if (to.route.page === "idea" && to.step) {
          await opening;
          if (state.route === to.route) await (to.step.kind === "card" ? study.continueLesson() : study.resume(to.step.question));
        }
      }
    } catch {
      // Reopening is a courtesy: whatever went wrong, the learner is at Home.
    }
    remembering = true;
    remember(true);
  }

  function setSidebar(sidebar: Sidebar, change: Partial<Parts> = {}, save = true): void {
    set({ sidebar, ...change });
    if (save) persist(SIDEBAR, serializeSidebar(sidebar));
  }

  const folders = () => state.sidebar.folders;
  const makeFolderId = (): FolderId => newId("f", port.random);

  /** What search goes through: the live Spaces in the sidebar's order, closed folders included (a Space in a closed folder is just as findable). */
  const searchOrder = (): SpaceEntry[] => arrange(state.spaces, folders(), state.sidebar.sort).flatMap((e) => (e.kind === "space" ? [e.space] : []));

  /** Reads begun, and the latest of them whose Space list is shown. */
  let readsBegun = 0;
  let readShown = 0;

  /**
   * Reads the Space list, and moves off a selection that is gone. A deleted Space's folder entry is left: `arrange` ignores it, and
   * it is right again if the Space comes back by sync. The list, its change token and where the route goes are published together,
   * after the last read: a read overtaken by a later one that is already shown publishes nothing (what it read is older), so it
   * can neither send the learner Home from a Space the later one found nor forget what this device keeps for that Space.
   */
  async function read(force = true): Promise<void> {
    if (!record) return;
    const mine = ++readsBegun;
    // What another device erased goes here too, before anything is listed; then what this device keeps for it (and for one erased
    // here), for the Spaces the record says may be forgotten. Not waited for: a removal that fails or hangs never holds up the list.
    const swept = await record.sweep();
    void forgetErased(swept.forgettable);
    // The token before the list: a change between the two makes the next read count as new, never one that changed look old.
    const token = await record.changeToken();
    const listed = await record.spaces();
    if (mine < readShown) {
      // A read asked for by a change outside the token (a dismissed offer) still has the pages read again.
      if (force) set({ revision: state.revision + 1 });
      return;
    }
    readShown = mine;
    // From here to `set`, nothing waits.
    const before = new Set(all.filter((s) => s.status === "live").map((s) => s.id));
    const titles = new Map(all.map((s) => [s.id, s.title]));
    all = listed;
    if (stranded.check(all, swept.erased.size > 0, port.clock.now())) set({ notice: "Some answers in your record belong to a Space whose beginning was deleted forever on another device. They are kept in its folder, not shown." });
    // A Space that sync took away (or another window deleted) takes with it its drafts, what its page remembered, and its notebook.
    const live = new Set(all.filter((s) => s.status === "live").map((s) => s.id));
    for (const s of all) if (s.status !== "live") forgetDrafts(s.id);
    for (const id of before) if (!all.some((s) => s.id === id)) forgetDrafts(id);
    spaceViews.keepSpaces([...live]);
    // What was typed in a Space that sync took away is not lost with it, and the learner is told once.
    notebooks.keepSpaces(
      live,
      async (id, drafts) => void (await rescueNotes(port.record, titles.get(id) ?? "", drafts, dayOf(port.clock.now()))),
      (id) => set({ notice: `Your unsaved note for “${titles.get(id) ?? "a Space"}” was saved to ${RESCUED_FOLDER}.` }),
      (id) => set({ notice: `Your unsaved note for “${titles.get(id) ?? "a Space"}” could not be kept on this device.` }),
    );
    // A re-read that finds nothing new (the window gaining the focus) leaves `revision` alone, so no screen reads its Space again for it.
    // What time decides (ready, worth revisiting, remembered for) changes with the minute, so a new minute counts as new.
    // Only where marks are drawn (not Settings).
    const minute = state.route.page === "settings" ? "" : `@${Math.floor(port.clock.now() / 60_000)}`;
    const seen = `${token}${minute}`;
    const same = seen === lastSeen && state.status === "ready";
    lastSeen = seen;
    // The record changed (by sync, or here): the Space on screen may owe lesson work (a report from another device, say).
    const on = spaceIn(state.route);
    if (lastToken !== null && token !== lastToken) {
      if (on) lessonWork.recordChanged(on);
      void study.recordChanged();
    }
    lastToken = token;
    // Asked of the route as it is now: a person who went somewhere while the record was being read must not be sent Home by a route read before they moved.
    const to = recovered(state.route, (s) => !live.has(s) || s === state.pendingArchive?.id);
    if (to) publishShown(to);
    if (to && sittings.state()) void sittings.leave();
    if (to && study.state()) void study.leave();
    set({ ...(to ? { route: to } : {}), status: "ready", ...(force || !same ? { revision: state.revision + 1 } : {}) });
  }

  /**
   * What this device keeps for Spaces erased from the record (their folder entries, kept-aside lines, unsaved notes, unsent
   * answers), given only the Spaces the record says may be forgotten. Never rejects: a failure is a notice, once per Space.
   */
  function forgetErased(gone: ReadonlySet<string>): Promise<void> {
    const kept = forgetSpaces(folders(), gone);
    if (kept !== folders()) setSidebar({ ...state.sidebar, folders: kept });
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
    set({ pendingArchive: null });
    // Drafts under way in it are ended first: nothing they were doing may be written to a Space that is going.
    forgetDrafts(pending.id);
    await act((r) => r.archiveSpace(pending.id));
  }

  /** Starts once: a second call (a remounted window) waits for the first. */
  async function begin(): Promise<void> {
    const sidebar = parseSidebar(await port.device.readText(SIDEBAR).catch(() => null));
    const appearance = parseAppearance(await port.device.readText(APPEARANCE).catch(() => null));
    // The rules come first: the device's reads are kept for the window they name.
    rules = parseRules(await port.device.readText(DEVICE_FILES.rules).catch(() => null));
    await notesDevice.load();
    set({ sidebar, appearance, notesOpen: notesDevice.get().panelOpen, notesWidth: notesDevice.get().panelWidth });
    // Reading it is optional: a shell that cannot say changes nothing.
    const moveNotice = await port.shell.storage().then((s) => s.notice, () => null);
    set({ moveNotice });
    await splits.load();
    try {
      record = await openRecord(port);
      set({ readOnly: record.readOnly });
      // Typed answers an earlier run left waiting for the model's reading.
      void grader.flush();
      await reopen(record);
      await read();
      lessonWork.started(all.filter((s) => s.status === "live").map((s) => s.id));
    } catch (e) {
      set({ status: "failed", problem: learnerMessage(e) });
    }
  }

  // The window asks before it goes: what was typed is saved first, and a delete still undoable is written.
  port.window.beforeClose(async () => {
    // The step is as fresh as the window's last moment, so "left a while ago" is measured from now.
    remember(true);
    await Promise.all([notebooks.flush(), commitArchive()]);
    await writes;
  });
  study.subscribe(() => remember());
  sittings.subscribe(() => remember());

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

  /** A learner who is still on the New space page lands on the new Space; one who went elsewhere finds it in the sidebar. */
  function landed(made: { id: SpaceId; here: boolean } | null) {
    if (made?.here) go({ page: "space", space: made.id });
    return made;
  }

  /** The sitting's page opens as soon as the sitting is under way: its first step (a lesson being written, say) is waited for there. */
  async function startSitting(options: BeginOptions): Promise<void> {
    set({ notice: null });
    const started = await sittings.begin(options, (space) => go({ page: "sitting", space }));
    if (!started) set({ notice: "Nothing is ready to study yet. Open an idea to begin." });
  }

  /** Whatever moves the window (a visit, or sync recovering it to Home) tells the lesson work which Space is now on screen. */
  function publishShown(to: Route): void {
    lessonWork.opened(spaceIn(to), spaceIn(state.route));
  }

  /** The idea session being opened by the last `go`, for a reopen that goes on from it. */
  let opening: Promise<void> = Promise.resolve();

  function go(route: Route): void {
    // The New space page is a place: going anywhere (even to the Home it was opened from) leaves it; a sketch under way goes on.
    if (spaceWork.state().newSpace.open) spaceWork.closeNewSpace();
    // A Space made before it had a big picture (or whose model was away, or whose first try failed) is given one, once, without the learner waiting.
    if (route.page === "space") void spaceWork.ensureOverview(route.space);
    const opened = spaceIn(route);
    publishShown(route);
    const revealed = opened ? reveal(folders(), opened) : folders();
    // A sitting is a session too, and drives the idea session itself: leaving its page ends it (and what it had open).
    if (route.page !== "sitting" && sittings.state()) void sittings.leave();
    // An idea's page is a session: opened on entering it and ended on leaving it.
    if (route.page === "idea") opening = study.open(route.space, route.idea).catch(() => undefined);
    else if (route.page !== "sitting" && study.state()) void study.leave();
    // A reply belongs to the idea it was asked about.
    if (tutor.state() && !(route.page === "idea" && route.idea === tutor.state()?.idea)) tutor.clear();
    if (revealed !== folders()) setSidebar({ ...state.sidebar, folders: revealed }, { route, editing: null });
    else set({ route, editing: null });
    remember();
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
      remember();
    },
    open(target) {
      go({ page: "space", space: target.space, ...(target.area ? { area: target.area } : {}), ...(target.idea ? { idea: target.idea } : {}) });
      if (target.note !== undefined && record) {
        setNotesOpen(true);
        notebooks.get(target.space).show(target.note);
      }
    },
    async searchIndex() {
      if (!record) return [];
      const r = record;
      return searchItems(await Promise.all(searchOrder().map((s) => r.space(s.id).state())), folders());
    },
    async searchNotes() {
      if (!record) return [];
      const r = record;
      const inOrder = searchOrder();
      const states = await Promise.all(inOrder.map((s) => r.space(s.id).state()));
      const notes = new Map(await Promise.all(inOrder.map(async (s) => [s.id, await r.space(s.id).notes().catch(() => [])] as const)));
      return searchItems(states, folders(), notes).filter((i) => i.group === "Notes");
    },

    lessons,
    splits,
    study,
    sittings,
    startSitting,
    tutor,
    work: {
      ...spaceWork,
      async startNewSpace() {
        return landed(await spaceWork.startNewSpace());
      },
      async answerQuestion(answer) {
        return landed(await spaceWork.answerQuestion(answer));
      },
    },
    async readSpace(id) {
      if (!record) throw new Error("the record is not open");
      const state = await record.space(id).state();
      // One reading of the Space: its bridges are those of the ideas this state shows.
      return { state, learning: learningOf(state, record.rules, port.clock.now()), bridges: await record.bridgesOf(state), offers: splits.offers(state) };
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
    async exportNotes(space) {
      if (!record) return null;
      try {
        set({ notice: null });
        await notebooks.get(space).saveAll();
        const handle = record.space(space);
        const [spaceState, cards] = await Promise.all([handle.state(), handle.notes()]);
        const out = exportNotes(spaceState.title, cards);
        return await port.shell.exportNotes(out.folder, out.files);
      } catch (e) {
        set({ notice: exportNotice(e) });
        return null;
      }
    },
    recentRead: (space, idea) => readNow(space, idea),
    readsHint: () => hintText(rules.notesMinutes),
    async readHistory(id) {
      const now = port.clock.now();
      const today = dayOf(now, port.clock.utcOffset(now));
      const shown = [...all.filter((s) => s.status === "live"), ...state.archive.map((t) => t.entry)].filter((e) => id === null || e.id === id);
      const spaces = new Map(shown.map((e) => [e.id, { title: e.title, icon: e.icon, colour: e.colour }] as const));
      if (!record) return { entries: [], spaces, today };
      const r = record;
      const lists = await Promise.all((id === null ? [...spaces.keys()] : [id]).map((s) => r.space(s).history().catch(() => [])));
      return { entries: lists.flat(), spaces, today };
    },
    async readActivity(id) {
      return record ? record.activity(id) : [];
    },
    async readOverview(id) {
      return record ? record.space(id).overview().catch(() => null) : null;
    },
    async readHome() {
      const now = port.clock.now();
      const today = dayOf(now, port.clock.utcOffset(now));
      if (!record) return { spaces: [], bridges: [], activity: [], today };
      const live = all.filter((s) => s.status === "live" && s.id !== state.pendingArchive?.id);
      const states = await Promise.all(
        live.map(async (entry) => {
          const state = await record!.space(entry.id).state();
          return { entry, state, learning: learningOf(state, record!.rules, now) };
        }),
      );
      const when = (e: SpaceEntry) => e.lastActivity ?? e.created ?? 0;
      states.sort((a, b) => when(b.entry) - when(a.entry) || (a.entry.id < b.entry.id ? -1 : 1));
      // A bridge into a Space held for Undo would lead nowhere: only bridges between the Spaces shown.
      const shown = new Set(states.flatMap((s) => s.state.areas.flatMap((a) => a.ideas.map((i) => i.id as string))));
      const bridges = (await record.bridges()).filter((b) => shown.has(b.ends[0]) && shown.has(b.ends[1]));
      return { spaces: states, bridges, activity: await record.activity(), today };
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
      const entry = all.find((s) => s.id === id && s.status === "live");
      if (!record || !entry) return;
      if (record.readOnly || entry.readOnly) return set({ notice: "This Space was made by a newer Jukpo: update to change it." });
      await commitArchive();
      const to = recovered(state.route, (s) => s === id);
      if (to) go(to);
      // Home and the pages read again (`revision`): the Space leaves every list at once, not only the sidebar.
      set({ pendingArchive: { id, title: entry.title, seconds: rules.undoSeconds }, notice: null, revision: state.revision + 1 });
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
          throw stillReadWords(e, id, (sid) => all.find((s) => s.id === sid)?.title);
        });
        await forgetErased(new Set(going));
      });
    },

    createFolder() {
      const id = makeFolderId();
      setSidebar({ ...state.sidebar, folders: addFolder(folders(), id) }, { editing: { kind: "folder", id }, notice: null });
    },
    renameFolder(id, title) {
      setSidebar({ ...state.sidebar, folders: renameFolder(folders(), id, title) }, { editing: null });
    },
    deleteFolder(id) {
      setSidebar({ ...state.sidebar, folders: deleteFolder(folders(), id) });
    },
    toggleFolder(id) {
      const open = folders().folders.find((f: Folder) => f.id === id)?.open ?? true;
      setSidebar({ ...state.sidebar, folders: setOpen(folders(), id, !open) });
    },
    edit(editing) {
      set({ editing });
    },

    drop(space, onto) {
      setSidebar({ ...state.sidebar, folders: dropOnto(folders(), space, onto) });
    },
    moveTo(space, row) {
      const picked = pick(folders(), space, row, makeFolderId);
      setSidebar({ ...state.sidebar, folders: picked.state }, picked.rename ? { editing: { kind: "folder", id: picked.rename } } : {});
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

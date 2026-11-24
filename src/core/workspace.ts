/**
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
 *   device's changes arriving by sync).
 *
 * - deleting a Space: it is held back for `undoSeconds` (the window's toast
 *   counts them and calls `commitDelete`; Undo calls `undoDelete`), and only
 *   then, or when the window closes, goes to Recently deleted (the record's
 *   trash). A crash or a kill during the hold loses the delete (the Space stays),
 *   the safe way round. A Space in the trash longer than `trashDays`, counted by
 *   this device (trash-clock.ts), is erased by a later read, never the first of a
 *   session nor on a view that may be stale; one another device erased is erased
 *   here when the record is read again, and this device's sidebar and page state
 *   for it are forgotten.
 *
 * What a caller may rely on: no method throws; a failure is `snapshot().notice`
 * and the change is not shown as made. A selected Space that is deleted, or
 * that sync takes away, is replaced by Home.
 */
import { createDrafting } from "./drafting";
import { exportNotes, exportNotice } from "./export";
import { createNotebook, type Notebook } from "./notebook";
import { createSpaceViews, type SpaceViews } from "./space-view";
import { createTrashClock } from "./trash-clock";
import { createNotesDevice, DEFAULT_NOTES, panelWidth } from "./notes-device";
import { cardsKey, hintMode, ideaKey, recentRead, setShown, spaceKey, tutorKey, type Recent } from "./reads";
import { createModels, type Models } from "./models";
import { GRADE_TASK } from "./grading/grade";
import { DEFAULT_RULES, parseRules, type Rules } from "./learning/rules";
import { DEVICE_FILES } from "./device-files";
import { landing, NOWHERE, parseWhere, serializeWhere, stepOf, type Where } from "./reopen";
import { dayOf } from "./calendar";
import type { HistoryEntry } from "./history";
import { createSpaceWork, type SpaceWorkApi } from "./spaces";
import { createSettling } from "./settling";
import { createLessons, type Lessons } from "./lessons";
import { createTeaching } from "./teaching";
import { createGrader, type Grader } from "./grader";
import { createSplits, type Offer, type SplitsApi } from "./splits";
import { createStudy, type Study } from "./study";
import { createSittings, type BeginOptions, type Sittings } from "./sittings";
import { createTutor, readContext, type Tutor } from "./tutor";
import type { BridgeChange, SpaceChange } from "./types";
import type { BridgeView } from "./record";
import type { SpaceState } from "./replay";
import { learningOf, type SpaceLearning } from "./learning";
import { parseAppearance, serializeAppearance, type Appearance } from "./appearance";
import { newId, type AreaId, type BridgeId, type EventId, type FolderId, type IdeaId, type SpaceId } from "./ids";
import type { LearningRecord, SpaceEntry } from "./record";
import { openRecord } from "./record";
import { searchItems, type SearchItem, type SearchTarget } from "./search";
import { addFolder, arrange, deleteFolder, dropOnto, moveTo, pick, renameFolder, reveal, setOpen, type DropTarget, type Entry, type Folder, type PickerRow } from "./sidebar/folders";
import { orderSpaces, type SortId } from "./sidebar/order";
import { clampWidth, DEFAULT_SIDEBAR, parseSidebar, serializeSidebar, type Sidebar } from "./sidebar/store";
import type { Port } from "./port";

export type Route =
  | { readonly page: "home" }
  | { readonly page: "space"; readonly space: SpaceId; readonly area?: AreaId; readonly idea?: IdeaId }
  /** One idea, to study freely: see study.ts. */
  | { readonly page: "idea"; readonly space: SpaceId; readonly idea: IdeaId }
  /** A sitting in one Space: see sittings.ts. */
  | { readonly page: "sitting"; readonly space: SpaceId }
  | { readonly page: "settings" };

/** The Space a route is in, if any. */
const spaceIn = (route: Route): SpaceId | null => ("space" in route ? route.space : null);

/** The sections of the Settings page; the one last open is remembered while the window is. */
export type SettingsSection = "appearance" | "model" | "storage" | "deleted" | "about";

/**
 * A Space in Recently deleted, and when it will be erased for good (ms), counted by this device from when it first saw it
 * there. `restorable` is false for one deleted before there was a trash. A Space another Space still reads is not listed.
 */
export interface TrashedSpace {
  readonly entry: SpaceEntry;
  readonly erasesAt: number;
  /** Whole days since it was deleted, and whole days (rounded up) until it is erased, as of when the list was drawn: 0 is "today" and "the next time the app opens". */
  readonly daysAgo: number;
  readonly daysLeft: number;
  readonly restorable: boolean;
}

/** What is being renamed in place, if anything. */
export type Editing = { readonly kind: "space"; readonly id: SpaceId } | { readonly kind: "folder"; readonly id: FolderId } | null;

/** A bridge as a Space's page sees it: from one of its ideas to an idea in another live Space. */
export interface SpaceBridge {
  readonly id: BridgeId;
  readonly sentence: string;
  readonly state: BridgeView["state"];
  readonly by: BridgeView["by"];
  /** The end in this Space. */
  readonly mine: IdeaId;
  /** The end in the other Space. */
  readonly other: { readonly idea: IdeaId; readonly title: string; readonly space: SpaceId; readonly spaceTitle: string };
}

/** A Space's page: its state, and its bridges to ideas in other Spaces (dismissed ones included, so they can be shown as dismissed). */
export interface SpaceView {
  readonly state: SpaceState;
  /** How its ideas stand as of the minute it was read (learning/). */
  readonly learning: SpaceLearning;
  readonly bridges: readonly SpaceBridge[];
  /** Splits and merges the Space is offered now (offers dismissed in the last 30 days left out); see splits.ts. */
  readonly offers: readonly Offer[];
}

/** Home: every live Space, the one most recently worked in first, with the bridges and the days that had events. */
export interface HomeView {
  readonly spaces: readonly { readonly entry: SpaceEntry; readonly state: SpaceState; readonly learning: SpaceLearning }[];
  readonly bridges: readonly BridgeView[];
  readonly activity: readonly { day: string; count: number }[];
  /** The Spaces whose events Home's History lists: the live ones and those in Recently deleted (an erased Space's history goes with it). */
  readonly historySpaces: readonly { readonly id: SpaceId; readonly title: string }[];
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
  /** Recently deleted: the Spaces in the trash, the most recently deleted first. */
  readonly trash: readonly TrashedSpace[];
  /** A Space just deleted, still undoable for `seconds`; null if none. */
  readonly pendingDelete: { readonly id: SpaceId; readonly title: string; readonly seconds: number } | null;
  /** How many days a Space stays in Recently deleted before it is erased. */
  readonly trashDays: number;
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
  /**
   * When the model's reading of typed answers is fetched (the grader's triggers, as plain functions for the screens that own the
   * moments): none waits on the model or throws, and each resolves when the grading it started is over. App start flushes by itself.
   */
  readonly grading: {
    /** A typed answer was just written in `space`: a batch is graded once enough wait. */
    answered(space: SpaceId, attempt: EventId): Promise<void>;
    /** The learner left an idea. */
    leftIdea(space: SpaceId): Promise<void>;
    /** A sitting closed. */
    sittingClosed(space: SpaceId): Promise<void>;
    state: Grader["state"];
    subscribe: Grader["subscribe"];
  };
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
  readHistory(id: SpaceId): Promise<HistoryEntry[]>;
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
   * Whether an idea's material (its note, or its Space's notebook) was read in the last 30 minutes, and until when:
   * what an answer on the idea asks before it counts. Device-local; null if not.
   */
  recentRead(space: SpaceId, idea: IdeaId): Recent | null;
  /** The learner keeps or dismisses a bridge (or changes its sentence). */
  setBridge(bridge: BridgeId, change: BridgeChange): Promise<void>;
  /** Changes a Space's icon and colour (names from style.ts). */
  setStyle(id: SpaceId, style: Pick<SpaceChange, "icon" | "colour">): Promise<void>;
  renameSpace(id: SpaceId, title: string): Promise<void>;
  /** Deletes a Space, undoably: it goes from the sidebar at once and is written to Recently deleted by `commitDelete` (a second delete commits the first). */
  deleteSpace(id: SpaceId): Promise<void>;
  /** Undo: the Space just deleted comes back as it was; nothing was written. */
  undoDelete(): void;
  /** The undo time is over (or the window is closing): the Space just deleted goes to Recently deleted. */
  commitDelete(): Promise<void>;
  /** Recently deleted's Restore. */
  restoreSpace(id: SpaceId): Promise<void>;
  /** Recently deleted's Delete forever: the Space is erased on this device and, as they sync, on the others. */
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
type Parts = Omit<Snapshot, "spaces" | "rows" | "trash" | "trashDays">;
const DAY = 86_400_000;

const SIDEBAR = DEVICE_FILES.sidebar;
const APPEARANCE = DEVICE_FILES.appearance;
const WHERE = DEVICE_FILES.where;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `models` is shared with Settings, so both see the same task settings and a refusal is heard where Settings listens. */
export function createWorkspace(port: Port, models: Models = createModels(port.models, port.device)): Workspace {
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
  // The app opens on Home: no Space is on screen until the learner goes to one.
  lessons.show(null);
  // What lesson work a Space owes (a report no lesson answered, a frozen idea, a bank to keep up) is looked at in the background.
  const settling = createSettling((space) => lessons.settle(space));
  const grader = createGrader({ record: () => record, models, modelOf: () => models.modelOf(GRADE_TASK), rules: () => rules });
  const drafting = createDrafting(models);
  const splits = createSplits({
    drafting,
    record: () => record,
    device: port.device,
    now: () => port.clock.now(),
    utcOffset: (at) => port.clock.utcOffset(at),
    changed: () => read(),
    // The ideas a split made, or a merge changed, get a lesson written afresh in the background; the old text stays readable until it arrives.
    regenerate: (space, ideas) => {
      for (const idea of ideas) void lessons.regenerate(space, idea).catch(() => undefined);
    },
    // A Space split may put its new Spaces in a folder named for the old one.
    folder: (name, spaces) => {
      const id = makeFolderId();
      let next = addFolder(state.sidebar.folders, id, name);
      for (const s of spaces) next = moveTo(next, s, id);
      setSidebar({ ...state.sidebar, folders: next });
    },
  });
  // An area's ideas written: the lessons the learner meets first are written ahead, quietly.
  const spaceWork = createSpaceWork({ models, drafting, random: port.random, record: () => record, changed: () => read(), areaWritten: (space, area) => void lessons.prepare(space, { area }).catch(() => undefined) });
  // The model's reading of an answer is an event like any other: the screens read the record again when a batch is over.
  grader.subscribe(() => {
    if (!grader.state().grading) void read().catch(() => undefined);
  });
  /** The 30-minute rule, asked in one place: the idea's cards, its note and the Space's notebook, in the window the rules name. */
  const readNow = (space: SpaceId, idea: IdeaId): Recent | null => recentRead(notesDevice.get().reads, [spaceKey(space), ideaKey(idea), cardsKey(idea), tutorKey(idea)], port.clock.now(), rules.notesMinutes * 60_000);
  const tutor = createTutor(models, async (space, idea) => (record ? readContext(record.space(space), idea) : null));
  const study = createStudy({
    record: () => record, rules: () => rules, now: () => port.clock.now(), random: port.random, device: port.device, lessons, splits: { propose: (s, o) => splits.propose(s, o), busy: () => { const phase = splits.state().proposal?.phase; return phase === "drafting" || phase === "writing"; } },
    grading: { answered: (space, attempt) => grader.answered(space, attempt), leftIdea: (space) => grader.flush(space), subscribe: (l) => grader.subscribe(l) },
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
    noteStarted: (space) => void notebooks.get(space)?.refresh(),
    changed: () => read(),
  });
  const sittings = createSittings({
    record: () => record, rules: () => record?.rules ?? DEFAULT_RULES, now: () => port.clock.now(), utcOffset: (at) => port.clock.utcOffset(at), random: port.random, device: port.device, study,
    ensureOverview: (space) => spaceWork.ensureOverview(space),
    grading: { sittingClosed: (space) => grader.flush(space), subscribe: (l) => grader.subscribe(l) },
  });
  const trashClock = createTrashClock(port.device, () => rules);
  /** When each Space in the trash counts its days from, on this device (trash-clock.ts). */
  let countFrom = new Map<SpaceId, number>();
  let purging = false;
  /** Spaces seen with events but no beginning, since when; and those already told of. */
  const waitingSince = new Map<SpaceId, number>();
  const strandedTold = new Set<SpaceId>();
  let parts: Parts = { status: "loading", problem: null, readOnly: false, pendingDelete: null, sidebar: DEFAULT_SIDEBAR, appearance: parseAppearance(null), route: { page: "home" }, settingsSection: "appearance", editing: null, notesOpen: DEFAULT_NOTES.panelOpen, notesWidth: DEFAULT_NOTES.panelWidth, moveNotice: null, revision: 0, notice: null };
  let state: Snapshot = build(parts, []);
  const listeners = new Set<() => void>();
  const notebooks = new Map<SpaceId, Notebook>();
  const notesDevice = createNotesDevice(port.device, () => port.clock.now(), (e) => set({ notice: messageOf(e) }), () => rules.notesMinutes * 60_000);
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
    const spaces = orderSpaces(entries.filter((s) => s.status === "live" && s.id !== parts.pendingDelete?.id), parts.sidebar.sort);
    const now = port.clock.now();
    const trash = entries
      .filter((s) => (s.status === "trashed" || s.status === "deleted") && s.trashedAt !== null && !s.stillRead)
      .map((entry) => {
        const from = countFrom.get(entry.id) ?? Math.max(entry.trashedAt!, now);
        const erasesAt = from + rules.trashDays * DAY;
        return { entry, erasesAt, daysAgo: Math.max(0, Math.floor((now - from) / DAY)), daysLeft: Math.max(0, Math.ceil((erasesAt - now) / DAY)), restorable: entry.status === "trashed" };
      })
      .sort((a, b) => b.erasesAt - a.erasesAt || (a.entry.id < b.entry.id ? -1 : 1));
    const rows = arrange(spaces, parts.sidebar.folders, parts.sidebar.sort).filter((e, _i, list) => {
      if (e.kind === "folder" || e.folder === null) return true;
      return list.some((f) => f.kind === "folder" && f.folder.id === e.folder && f.folder.open);
    });
    return { ...parts, spaces, rows, trash, trashDays: rules.trashDays };
  }

  function set(change: Partial<Parts>): void {
    parts = { ...parts, ...change };
    state = build(parts, all);
    for (const l of listeners) l();
  }

  const fail = (e: unknown) => set({ notice: messageOf(e) });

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
      const st = live && route.page !== "home" && route.page !== "settings" ? await rec.space(route.space).state() : null;
      const known = (id: SpaceId) => (st && st.id === id && st.status === "live" ? { areas: st.areas.map((a) => ({ id: a.id, ideas: a.ideas.map((i) => i.id) })) } : null);
      const to = landing(saved, known, port.clock.now(), rules.reopenHours);
      if (moved()) {
        // Where the learner went is where they are.
      } else if (to.kind === "sitting") {
        set({ settingsSection: saved.settings });
        // Not through `startSitting`: it goes to the sitting's page when it is begun, which a learner who has moved meanwhile must not be taken to.
        const started = await sittings.begin({ space: to.space, revisitsOnly: to.revisitsOnly });
        if (moved()) {
          // They went elsewhere while it was being restored: the sitting is let go, and can be started again from its Space or Home.
          if (started) void sittings.leave();
        } else if (started && sittings.state()) go({ page: "sitting", space: to.space });
        else go({ page: "space", space: to.space });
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

  /** Reads the Space list, and moves off a selection that is gone. A deleted Space's folder entry is left: `arrange` ignores it, and it is right again if the Space comes back by sync. */
  async function read(force = true): Promise<void> {
    if (!record) return;
    // What another device erased goes here too, before anything is listed; then what this device keeps for it.
    await record.sweep();
    const erasedNow = await record.erased();
    forgetErased(erasedNow);
    const before = new Set(all.filter((s) => s.status === "live").map((s) => s.id));
    const titles = new Map(all.map((s) => [s.id, s.title]));
    all = await record.spaces();
    // This device's own count of each Space's days in the trash (every one it sees there, listed or not).
    countFrom = trashClock.observe(port.clock.now(), all.filter((s) => (s.status === "trashed" || s.status === "deleted") && s.trashedAt !== null).map((s) => ({ id: s.id, since: s.trashedAt! })));
    // A Space past its days is erased by a read this device's view can be trusted for (never the first of a session).
    if (!purging && trashClock.mayPurge(port.clock.now())) {
      purging = true;
      try {
        if (await purge()) return read(force);
      } finally {
        purging = false;
      }
    }
    // A Space whose folder has events but whose beginning never arrives: once markers exist, the likeliest cause is another
    // device erasing the Space that made it (a split) while this or a third device worked in it. It cannot converge, so the
    // learner is told once, after it has stayed so past the quiet time, and nothing is erased by guess.
    const nowMs = port.clock.now();
    for (const id of [...waitingSince.keys()]) if (!all.some((s) => s.id === id && s.status === "waiting")) waitingSince.delete(id);
    for (const s of all) if (s.status === "waiting" && !waitingSince.has(s.id)) waitingSince.set(s.id, nowMs);
    const stranded = erasedNow.size > 0 && [...waitingSince].some(([id, since]) => nowMs - since >= rules.trashQuietMinutes * 60_000 && !strandedTold.has(id) && strandedTold.add(id));
    if (stranded) set({ notice: "Some answers in your record belong to a Space whose beginning was deleted forever on another device. They are kept in its folder, not shown." });
    // A Space that sync took away (or another window deleted) takes its drafts with it.
    const forget = (id: SpaceId) => {
      spaceWork.forgetSpace(id);
      lessons.forgetSpace(id);
    };
    for (const s of all) if (s.status !== "live") forget(s.id);
    for (const id of before) if (!all.some((s) => s.id === id)) forget(id);
    // What a Space's page remembered goes with the Space.
    spaceViews.keepSpaces(all.filter((s) => s.status === "live").map((s) => s.id));
    for (const [id, nb] of [...notebooks]) {
      if (all.some((s) => s.status === "live" && s.id === id)) continue;
      notebooks.delete(id);
      // What was typed in a Space that sync took away is not lost with it, and the learner is told once.
      void nb.orphan().then((kept) => {
        if (kept) set({ notice: `Your unsaved note for “${titles.get(id) ?? "a Space"}” was kept in this device's orphans folder.` });
      });
    }
    // A re-read that finds nothing new (the window gaining the focus) leaves `revision` alone, so no screen reads its Space again for it.
    // What time decides (ready, worth revisiting, remembered for) changes with the minute, so a new minute counts as new.
    // Only where marks are drawn (not Settings).
    const minute = state.route.page === "settings" ? "" : `@${Math.floor(port.clock.now() / 60_000)}`;
    const token = await record.changeToken();
    const seen = `${token}${minute}`;
    const same = seen === lastSeen && state.status === "ready";
    lastSeen = seen;
    // The record changed (by sync, or here): the Space on screen may owe lesson work (a report from another device, say).
    const on = spaceIn(state.route);
    if (lastToken !== null && token !== lastToken && on) settling.ask(on);
    if (lastToken !== null && token !== lastToken) void study.recordChanged();
    lastToken = token;
    // Asked of the route as it is now, after every await: a person who went somewhere while the record was being read must not be sent Home by a route read before they moved.
    const route = state.route;
    const gone = (route.page === "space" || route.page === "idea" || route.page === "sitting") && (!all.some((s) => s.status === "live" && s.id === route.space) || route.space === state.pendingDelete?.id);
    if (gone && sittings.state()) void sittings.leave();
    if (gone && study.state()) void study.leave();
    set({ ...(gone ? { route: { page: "home" } as Route } : {}), status: "ready", ...(force || !same ? { revision: state.revision + 1 } : {}) });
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

  /** This device's own state for Spaces erased from the record: their sidebar folder, and how their page was left. */
  function forgetErased(gone: ReadonlySet<SpaceId>): void {
    if (gone.size === 0) return;
    const of = folders().of;
    if (Object.keys(of).some((s) => gone.has(s as SpaceId))) {
      setSidebar({ ...state.sidebar, folders: { ...folders(), of: Object.fromEntries(Object.entries(of).filter(([s]) => !gone.has(s as SpaceId))) } });
    }
    const d = notesDevice.get();
    const keyOf = (k: string) => k.slice(k.indexOf(":") + 1);
    if (Object.keys(d.spaces).some((s) => gone.has(s as SpaceId)) || Object.keys(d.reads).some((k) => gone.has(keyOf(k) as SpaceId)) || Object.keys(d.dismissed).some((k) => [...gone].some((s) => k.startsWith(s)))) {
      notesDevice.update((n) => ({
        ...n,
        spaces: Object.fromEntries(Object.entries(n.spaces).filter(([s]) => !gone.has(s as SpaceId))),
        reads: Object.fromEntries(Object.entries(n.reads).filter(([k]) => !gone.has(keyOf(k) as SpaceId))),
        dismissed: Object.fromEntries(Object.entries(n.dismissed).filter(([k]) => ![...gone].some((s) => k.startsWith(s)))),
      }));
    }
  }

  /** Erases what has been in the trash longer than this device has counted; true if anything was. Never a Space from a newer Jukpo or one still read. */
  async function purge(): Promise<boolean> {
    if (!record || record.readOnly) return false;
    const now = port.clock.now();
    let any = false;
    for (const e of all) {
      if ((e.status !== "trashed" && e.status !== "deleted") || e.readOnly || e.stillRead) continue;
      const from = countFrom.get(e.id);
      if (from === undefined || from + rules.trashDays * DAY > now) continue;
      await record.eraseSpace(e.id).then(() => (any = true), fail);
    }
    return any;
  }

  /** Writes the delete that was waiting for its undo time to pass, if there is one. */
  async function commitDelete(): Promise<void> {
    const pending = state.pendingDelete;
    if (!pending) return;
    set({ pendingDelete: null });
    // Drafts under way in it are ended first: nothing they were doing may be written to a Space that is going.
    spaceWork.forgetSpace(pending.id);
    lessons.forgetSpace(pending.id);
    await act((r) => r.trashSpace(pending.id));
  }

  /** Starts once: a second call (a remounted window) waits for the first. */
  async function begin(): Promise<void> {
    const sidebar = parseSidebar(await port.device.readText(SIDEBAR).catch(() => null));
    const appearance = parseAppearance(await port.device.readText(APPEARANCE).catch(() => null));
    // The rules come first: the device's reads are kept for the window they name.
    rules = parseRules(await port.device.readText(DEVICE_FILES.rules).catch(() => null));
    await notesDevice.load();
    await trashClock.load();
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
      // Lesson work an earlier run left owed (a rewrite lost to a restart, or failed), in every Space, quietly.
      for (const s of all) if (s.status === "live") settling.ask(s.id);
    } catch (e) {
      set({ status: "failed", problem: messageOf(e) });
    }
  }

  function notebook(space: SpaceId): Notebook {
    let nb = notebooks.get(space);
    if (!nb) {
      if (!record) throw new Error("the record is not open");
      nb = createNotebook({ space: record.space(space), spaceId: space, device: notesDevice, now: () => port.clock.now() });
      notebooks.set(space, nb);
      // A note opened or closed changes what an answer counts for: the question on the idea page says so at once.
      let seen = notesDevice.get().reads;
      nb.subscribe(() => {
        if (notesDevice.get().reads === seen) return;
        seen = notesDevice.get().reads;
        void study.retag();
      });
      void nb.refresh();
    }
    return nb;
  }

  async function flushNotes(): Promise<void> {
    const all = [...notebooks.values()];
    // Kept first, before anything is waited for (a reload gives no time for that); a save that then succeeds clears it again.
    const kept = all.map((nb) => nb.stash());
    await Promise.all(all.map((nb) => nb.saveAll()));
    await Promise.all(kept);
    await notesDevice.flush();
  }
  // The window asks before it goes: what was typed is saved first, and a delete still undoable is written.
  port.window.beforeClose(async () => {
    // The step is as fresh as the window's last moment, so "left a while ago" is measured from now.
    remember(true);
    await Promise.all([flushNotes(), commitDelete()]);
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

  async function startSitting(options: BeginOptions): Promise<void> {
    set({ notice: null });
    const started = await sittings.begin(options);
    const now = sittings.state();
    if (started && now) go({ page: "sitting", space: now.space });
    else if (!started) set({ notice: "Nothing is ready to study yet. Open an idea to begin." });
  }

  /** The idea session being opened by the last `go`, for a reopen that goes on from it. */
  let opening: Promise<void> = Promise.resolve();

  function go(route: Route): void {
    // The New space page is a place: going anywhere (even to the Home it was opened from) leaves it; a sketch under way goes on.
    if (spaceWork.state().newSpace.open) spaceWork.closeNewSpace();
    // A Space made before it had a big picture (or whose model was away) is given one, once, without the learner waiting.
    if (route.page === "space") void spaceWork.ensureOverview(route.space);
    // A Space opened: what it owes is settled, and its next New ideas are written ahead, all in the background, its work before
    // every other Space's.
    const opened = spaceIn(route);
    lessons.show(opened);
    if (opened && opened !== spaceIn(state.route)) {
      settling.ask(opened);
      void lessons.prepare(opened).catch(() => undefined);
    }
    const revealed = route.page === "space" || route.page === "idea" || route.page === "sitting" ? reveal(folders(), route.space) : folders();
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
    grading: {
      answered: (space, attempt) => grader.answered(space, attempt),
      leftIdea: (space) => grader.flush(space),
      sittingClosed: (space) => grader.flush(space),
      state: () => grader.state(),
      subscribe: (listener) => grader.subscribe(listener),
    },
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
        await Promise.all([...notebooks.values()].map((nb) => nb.refresh()));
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
        notebook(target.space).show(target.note);
      }
    },
    async searchIndex() {
      if (!record) return [];
      const r = record;
      // In the sidebar's order, closed folders included: a Space in a closed folder is just as findable.
      const inOrder = arrange(state.spaces, folders(), state.sidebar.sort).flatMap((e) => (e.kind === "space" ? [e.space] : []));
      return searchItems(await Promise.all(inOrder.map((s) => r.space(s.id).state())), folders());
    },
    async searchNotes() {
      if (!record) return [];
      const r = record;
      const inOrder = arrange(state.spaces, folders(), state.sidebar.sort).flatMap((e) => (e.kind === "space" ? [e.space] : []));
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
      const mine = new Set(state.areas.flatMap((a) => a.ideas.map((i) => i.id as string)));
      const bridges = (await record.bridges()).filter((b) => mine.has(b.ends[0]) !== mine.has(b.ends[1]));
      // The other end: found in the other live Spaces (a bridge whose other idea is gone is not listed by the record).
      const elsewhere = new Map<string, SpaceBridge["other"]>();
      if (bridges.length > 0) {
        for (const e of all.filter((s) => s.status === "live" && s.id !== id)) {
          for (const area of (await record.space(e.id).state()).areas) for (const i of area.ideas) elsewhere.set(i.id, { idea: i.id, title: i.title, space: e.id, spaceTitle: e.title });
        }
      }
      const out: SpaceBridge[] = [];
      for (const b of bridges) {
        const [mineEnd, otherEnd] = mine.has(b.ends[0]) ? b.ends : [b.ends[1], b.ends[0]];
        const other = elsewhere.get(otherEnd);
        if (other) out.push({ id: b.id, sentence: b.sentence, state: b.state, by: b.by, mine: mineEnd, other });
      }
      return { state, learning: learningOf(state, record.rules, port.clock.now()), bridges: out, offers: splits.offers(state) };
    },
    notebook,
    flushNotes,
    setNotesOpen,
    setNotesWidth,
    spaceViews,
    async addNote(space, idea) {
      if (!record) return;
      setNotesOpen(true);
      await notebook(space).add(idea);
    },
    async removeHighlight(space, highlight) {
      if (!record) return;
      try {
        await record.space(space).unhighlight(highlight);
        await read();
      } catch (e) {
        set({ notice: messageOf(e) });
      }
    },
    async exportNotes(space) {
      if (!record) return null;
      try {
        set({ notice: null });
        await notebook(space).saveAll();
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
    async readHistory(id) {
      return record ? record.space(id).history() : [];
    },
    async readHome() {
      const now = port.clock.now();
      const today = dayOf(now, port.clock.utcOffset(now));
      if (!record) return { spaces: [], bridges: [], activity: [], historySpaces: [], today };
      const live = all.filter((s) => s.status === "live" && s.id !== state.pendingDelete?.id);
      const states = await Promise.all(
        live.map(async (entry) => {
          const state = await record!.space(entry.id).state();
          return { entry, state, learning: learningOf(state, record!.rules, now) };
        }),
      );
      const when = (e: SpaceEntry) => e.lastActivity ?? e.created ?? 0;
      states.sort((a, b) => when(b.entry) - when(a.entry) || (a.entry.id < b.entry.id ? -1 : 1));
      const historySpaces = [...states.map((s) => s.entry), ...state.trash.map((t) => t.entry)].map((e) => ({ id: e.id, title: e.title }));
      // A bridge into a Space held for Undo would lead nowhere: only bridges between the Spaces shown.
      const shown = new Set(states.flatMap((s) => s.state.areas.flatMap((a) => a.ideas.map((i) => i.id as string))));
      const bridges = (await record.bridges()).filter((b) => shown.has(b.ends[0]) && shown.has(b.ends[1]));
      return { spaces: states, bridges, activity: await record.activity(), historySpaces, today };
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
    async deleteSpace(id) {
      const entry = all.find((s) => s.id === id && s.status === "live");
      if (!record || !entry) return;
      if (record.readOnly || entry.readOnly) return set({ notice: "This Space was made by a newer Jukpo: update to change it." });
      await commitDelete();
      const route = state.route;
      const here = (route.page === "space" || route.page === "idea" || route.page === "sitting") && route.space === id;
      if (here) go({ page: "home" });
      // Home and the pages read again (`revision`): the Space leaves every list at once, not only the sidebar.
      set({ pendingDelete: { id, title: entry.title, seconds: rules.undoSeconds }, notice: null, revision: state.revision + 1 });
    },
    undoDelete() {
      if (state.pendingDelete) set({ pendingDelete: null, revision: state.revision + 1 });
    },
    commitDelete,
    async restoreSpace(id) {
      await act((r) => r.restoreSpace(id));
    },
    async eraseSpace(id) {
      await act(async (r) => {
        await r.eraseSpace(id);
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

/**
 * The core's public face, and the only part of the core the UI may import.
 *
 * The core holds the learning record and its rules. It reaches the outside
 * world only through the `Port` it is given (`createCore`), and everything
 * below is what the UI may rely on: the factories, the view types the UI
 * renders, and the pure helpers it shares with the core so that the two
 * cannot disagree (grading words, limits, ordering, search, appearance).
 * Every other module under `src/core/` is internal and may change freely.
 * The desktop side and tests import the modules they need directly; a name
 * is exported here only when the UI uses it.
 */
import { summariseHome, type HomeSummary } from "./record/home";
import { createModels, type Models } from "./models/models";
import { TASKS } from "./tasks";
import { taskModelMenu as taskModelMenuOf, taskRows as taskRowsOf } from "./models/customize";
import type { ProviderStatus, Tiers } from "./port";
import type { TaskId } from "./models/tasks";
import type { TaskSettings } from "./models/task-settings";
import type { Port } from "./port";
import { openRecord, type LearningRecord } from "./record/record";

export interface Core {
  homeSummary(): Promise<HomeSummary>;
  /** Opens the learning record, making it (and this device's id) if the folder is new. */
  openRecord(): Promise<LearningRecord>;
  /**
   * Language models: replies, the learner's settings for them, the work they do, and the diagnostics page's view
   * (models/models.ts).
   */
  readonly models: Models;
}

/** Settings' task list (`taskRows` in models/customize.ts), over the app's task table. */
export const taskRows = (statuses: readonly ProviderStatus[] | null, tiers: Tiers, settings: TaskSettings) =>
  taskRowsOf(TASKS, statuses, tiers, settings);
/** A task's model menu (`taskModelMenu` in models/customize.ts), over the app's task table. */
export const taskModelMenu = (statuses: readonly ProviderStatus[] | null, tiers: Tiers, task: TaskId) =>
  taskModelMenuOf(TASKS, statuses, tiers, task);

export function createCore(port: Port): Core {
  return {
    homeSummary: () => summariseHome(port),
    openRecord: () => openRecord(port),
    models: createModels(port.models, TASKS, port.device, port.clock),
  };
}

// Identifiers and the record's plain value types.
export type { SpaceId, AreaId, IdeaId, KeyPointId, MustHaveId, CardId, OptionId, EventId, FolderId } from "./ids";
export type { IdeaKind, Opener, Mark, TapQuestion, FillQuestion, Grade, HighlightPlace } from "./types";
export { MARKS } from "./types";

// The record as the UI reads it: replayed state, history, timeline, notes.
export type { SpaceBridge, SpaceEntry } from "./record/record";
export type { HistoryEntry, HistoryKind, ActivityDay } from "./record/history";
export { activityGrid, activityOf, activityWords } from "./record/history";
export type { HistoryShow } from "./record/timeline";
export { timelineOf, HISTORY_SHOWS } from "./record/timeline";
export type { SpaceState, AreaView, IdeaView, IdeaPlace } from "./record/replay";
export { plural, spaceCounts } from "./counts";
export { UNSORTED, ideaIn, placeOf } from "./record/replay";
export type { Notebook, NotebookView, CardView } from "./notes/notebook";
export { noteTitle } from "./notes/notebook";
export { SPACE_NOTEBOOK, SPACE_NOTEBOOK_TITLE } from "./notes/notes";
export { PANEL_WIDTH } from "./notes/notes-device";
export { coverOf, dueCover } from "./notes/notes-cover";
export {
  bySpace,
  recent,
  findNotes,
  keptOf,
  spaceHighlights,
  isDue,
  rowOf,
  nothingYet,
  spaceSummary,
  RECENT_BUCKETS,
} from "./notes/all-notes";
export type { NotesSpace, NoteRow, SpaceNotes, Kept, Found, Marked as FoundText, ReadLately } from "./notes/all-notes";
export { quoteBlock } from "./notes/note-text";
export { NOTE_MAX as REPORT_NOTE_MAX } from "./record/note";

// The workspace: the app's state, routes, and per-Space views.
export { createWorkspace } from "./workspace/workspace";
export type { Workspace } from "./workspace/workspace";
export type { ExportScope } from "./workspace/notes";
export type { SpaceView, HomeView, HistoryRead, NotesPageRead } from "./workspace/pages";
export type { Snapshot } from "./workspace/state";
export type { ArchivedSpace } from "./workspace/archive";
export type { HistoryRoute, NotesRoute, SettingsSection } from "./workspace/route";
export { historyRoute } from "./workspace/route";
export type { Camera, KeptCamera } from "./spaces/space-view";

// Adding and splitting Spaces, areas and ideas.
export type { SpaceWork } from "./spaces/jobs";
export { ADD_LIMITS, newIdeaProblem } from "./spaces/names";
export type { SplitsState } from "./spaces/splits";
export { canSplitSpace } from "./spaces/splits";
export type { Offer } from "./learning/size";

// Sidebar: order, width, folders, search.
export { SORTS } from "./sidebar/order";
export type { SortId } from "./sidebar/order";
export { MIN_WIDTH, MAX_WIDTH, DEFAULT_WIDTH, clampWidth } from "./sidebar/store";
export { pickerRows, stepRow, choosable, isInFolder } from "./sidebar/folders";
export type { Folder, PickerRow, DropTarget } from "./sidebar/folders";
export { GROUPS, search, flatten, runs, words, startsWords } from "./spaces/search";
export type { SearchItem, SearchGroup } from "./spaces/search";

// Device: appearance, updates, icons and colours.
export { THEMES, TEXT_SIZES, WIDTHS, WINDOW_BUTTONS, resolveTheme, resolveMotion } from "./device/appearance";
export { updateLine } from "./device/updates";
export { whenIconsLoaded, iconsLoaded, NO_ICON, styleOf, searchIcons } from "./look/style";
export type { IconEntry } from "./look/style";
export { HUES, colourOfHue } from "./record/colour";

// The port's value types the UI shows (the `Port` itself is for the desktop).
export type {
  Port,
  PlanId,
  ProviderId,
  ProviderStatus,
  ProviderPatch,
  ModelChoice,
  Tier,
  Tiers,
  Completion,
  ProviderUsage,
  UsageWindow,
  UpdateStatus,
  StorageInfo,
  Platform,
  RandomPort,
} from "./port";
export { PROVIDER_IDS, TIERS, isPlan } from "./port";

// Models: providers, tiers, tasks, settings, usage, and the activity of calls.
export { providersInUse } from "./models/model-settings";
export { fixedInSettings } from "./models/model-error";
export type { ModelDiagnostics } from "./models/models";
export type { TaskCalls } from "./models/call-log";
export { learnerMessage } from "./learner-message";
export type { WorkError } from "./learner-message";
export { GUIDES, showLink, statusLine, planAdvice, connectSteps, openaiChange } from "./models/providers";
export type { Tone } from "./models/providers";
export { NO_TIERS, TIER_INFO, tierMenu, tierSummary, sameChoice, isModel, levelsOf, shortModel } from "./models/tiers";
export { fixedPart } from "./models/tasks";
export type { TaskId } from "./models/tasks";
export { TASKS } from "./tasks";
export { MAX_INSTRUCTIONS } from "./models/task-settings";
export type { TaskModel, TaskSettings } from "./models/task-settings";
export { DEFAULT_WORK_SETTINGS } from "./models/model-work-settings";
export type { WorkSettings } from "./models/model-work-settings";
export { chosenKey, countLine } from "./models/customize";
export type { TaskRow } from "./models/customize";
export { resetsIn, tone, usedText, windowName } from "./models/usage";
export { waitedFor, canRetry, doneLine, endedBetween } from "./models/activity";
export type { ActivityView, ModelCall, QueuedCall } from "./models/activity";

// Questions, answers and marks: checking and laying out what the learner answers.
export { checkTap, layoutTap, tapGrade, startingAnswer, answerOf, blankMark, numberedDiagram } from "./learning/taps";
export type { TapResult, TapLayout, DraftAnswer } from "./learning/taps";
export { checkFill, promptParts, unreadableGaps } from "./learning/fill";
export type { FillResult } from "./learning/fill";
export { kindOf } from "./learning/kinds";
export { listed } from "./content/steps";
export { cleanDiagram, diagramProblem } from "./content/rich";
export { overallWord, selfMarks, selfGrade, MARK_WORDS } from "./learning/marks";
export type { OverallWord } from "./learning/marks";
export { disputable, modelReading, readAnswer } from "./learning/evidence";

// Learning standing and the rules behind it.
export type { SpaceLearning, Level } from "./learning";
export { levelGroup } from "./learning";
export { DEFAULT_RULES } from "./learning/rules";

// Studying: sessions, plans, sittings, the tutor.
export type { Study } from "./study/study";
export { lessonParked } from "./study/study";
export { MAX_MARGIN_NOTE, type MarginNote } from "./study/highlighting";
export type { IdeaSession, Ask, Tag, Plan, PlanDot, PlanWhat, Look } from "./study/session";
export type { PointResult } from "./study/answers";
export { VERDICT } from "./study/answers";
export type { SittingState, SittingPart, Chosen } from "./study/sittings";
export type { Intent, Close } from "./learning/sitting";
export { ABOUT_SELECTION } from "./tutor";
export type { AboutSelection, TutorState } from "./tutor";
export { passageOf } from "./tutor/prompt";

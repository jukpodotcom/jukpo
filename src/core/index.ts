/**
 * The core's public face, and the only part of the core the UI may import. Every other module under `src/core/` is
 * internal and may change freely; a name is exported here only when the UI uses it (the desktop side and tests import
 * what they need directly).
 */
import { summariseHome, type HomeSummary } from "./record/home";
import { createModels, type Models } from "./models/models";
import { TASKS } from "./tasks";
import { taskRows, type TaskGroupRows } from "./models/customize";
import type { Platform, ProviderId, ProviderStatus, Tiers } from "./port";
import type { TaskSettings } from "./models/task-settings";
import type { Port } from "./port";
import { providerRows, type ProviderRow } from "./models/providers";
import { tierRows, type TierRow } from "./models/tiers";
import { createUpdates, type Updates } from "./device/updates";
import { openRecord, type LearningRecord } from "./record/record";

interface Core {
  homeSummary(): Promise<HomeSummary>;
  /** Opens the learning record, making it (and this device's id) if the folder is new. */
  openRecord(): Promise<LearningRecord>;
  /** Language models: replies, the learner's settings for them, and the work they do (models/models.ts). */
  readonly models: Models;
  /** Settings' task list over the app's task table, each row with its model menu (models/customize.ts). Pure. */
  taskRows(statuses: readonly ProviderStatus[] | null, tiers: Tiers | null, settings: TaskSettings): TaskGroupRows[];
  /** Settings' tiers, each row with its menu and level select, and whether nothing answers yet (models/tiers.ts). */
  tierRows(
    statuses: readonly ProviderStatus[] | null,
    tiers: Tiers | null,
  ): { rows: TierRow[]; nothingAnswers: boolean };
  /** Settings' providers, each row with what it says and, for a plan, what to do next (models/providers.ts). */
  providerRows(statuses: readonly ProviderStatus[], asking: ReadonlySet<ProviderId>, platform: Platform): ProviderRow[];
  /** Updating the app, each status as About's line (device/updates.ts). */
  readonly updates: Updates;
}

export function createCore(port: Port): Core {
  return {
    homeSummary: () => summariseHome(port),
    openRecord: () => openRecord(port),
    models: createModels(port.models, TASKS, port.device, port.clock),
    taskRows: (statuses, tiers, settings) => taskRows(TASKS, statuses, tiers, settings),
    tierRows,
    providerRows,
    updates: createUpdates(port.updates),
  };
}

// Identifiers and the record's plain value types.
export type { SpaceId, AreaId, IdeaId, KeyPointId, MustHaveId, CardId, OptionId, EventId, FolderId } from "./ids";
export type { IdeaKind, Opener, Mark, TapQuestion, FillQuestion, Grade, HighlightPlace } from "./types";
export { MARKS } from "./types";

// The record as the UI reads it: replayed state, history, timeline, notes.
export type { SpaceBridge, SpaceEntry } from "./record/record";
export type { HistoryEntry, HistoryKind, ActivityDay } from "./record/history";
export { activityGrid, activityWords } from "./record/history";
export type { HistoryShow } from "./record/timeline";
export { timelineOf, HISTORY_SHOWS } from "./record/timeline";
export type { SpaceState, AreaView, IdeaView, IdeaPlace } from "./record/replay";
export { plural, spaceCounts } from "./counts";
export { placeOf } from "./record/replay";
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
  nothingYet,
  spaceSummary,
} from "./notes/all-notes";
export type { NotesSpace, NoteRow, Kept, FoundText, ReadLately } from "./notes/all-notes";
export { quoteBlock } from "./notes/note-text";
export { REPORT_NOTE_MAX } from "./record/note";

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
export type { Offer } from "./learning/size";

// Sidebar: order, width, folders, search.
export { SORTS } from "./sidebar/order";
export { MIN_WIDTH, MAX_WIDTH, DEFAULT_WIDTH, clampWidth } from "./sidebar/store";
export { pickerRows, stepRow, choosable, isInFolder } from "./sidebar/folders";
export type { Folder, PickerRow, DropTarget } from "./sidebar/folders";
export { GROUPS, search, runs, words, startsWords } from "./spaces/search";
export type { SearchGroup } from "./spaces/search";

// Device: appearance, updates, icons and colours.
export { THEMES, TEXT_SIZES, WIDTHS, WINDOW_BUTTONS, resolveTheme, resolveMotion } from "./device/appearance";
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
  StorageInfo,
  Platform,
  RandomPort,
} from "./port";
export { PROVIDER_IDS, TIERS } from "./port";

// Models: providers, tiers, tasks, settings, usage, and the activity of calls.
export { fixedInSettings } from "./models/model-error";
export type { ModelDiagnostics } from "./models/models";
export type { TaskCalls } from "./models/call-log";
export { learnerMessage } from "./learner-message";
export type { WorkError } from "./learner-message";
export { GUIDES, openaiChange } from "./models/providers";
export type { ProviderRow } from "./models/providers";
export { shortModel } from "./models/tiers";
export type { TierRow } from "./models/tiers";
export { fixedPart } from "./models/tasks";
export type { TaskId } from "./models/tasks";
export { TASKS } from "./tasks";
export { MAX_INSTRUCTIONS } from "./models/task-settings";
export type { TaskModel, TaskSettings } from "./models/task-settings";
export { DEFAULT_WORK_SETTINGS } from "./models/model-work-settings";
export type { WorkSettings } from "./models/model-work-settings";
export { countLine } from "./models/customize";
export type { TaskRow } from "./models/customize";
export { resetsIn } from "./models/usage";
export type { PlanUsage, UsageLimit } from "./models/usage";
export { waitedFor, canRetry, endedBetween } from "./models/activity";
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

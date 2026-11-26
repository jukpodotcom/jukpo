/**
 * The core's public face. The UI imports from here only. The core holds the
 * learning record and its rules and reaches the outside world only through
 * the `Port` it is given.
 */
import { summariseHome, type HomeSummary } from "./record/home";
import { createModels, type Models } from "./models/models";
import { createActivity } from "./models/activity";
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
  /** Replies from language models. */
  readonly models: Models;
}

/** Settings' task list (`taskRows` in models/customize.ts), over the app's task table. */
export const taskRows = (statuses: readonly ProviderStatus[] | null, tiers: Tiers, settings: TaskSettings) => taskRowsOf(TASKS, statuses, tiers, settings);
/** A task's model menu (`taskModelMenu` in models/customize.ts), over the app's task table. */
export const taskModelMenu = (statuses: readonly ProviderStatus[] | null, tiers: Tiers, task: TaskId) => taskModelMenuOf(TASKS, statuses, tiers, task);

export function createCore(port: Port): Core {
  return { homeSummary: () => summariseHome(port), openRecord: () => openRecord(port), models: createModels(port.models, TASKS, port.device, createActivity(port.clock)) };
}

export { RecordError } from "./record/record";
export type { LearningRecord, SpaceEntry, NewSpace, BridgeView, SpaceBridge, SpaceHandle } from "./record/record";
export type { HistoryEntry, HistoryDay, HistoryKind, AnswerLine, ActivityDay, ActivityCell } from "./record/history";
export { groupByDay, activityGrid, activityOf, activityWords } from "./record/history";
export type { HistoryShow, Timeline, TimelineMonth } from "./record/timeline";
export { timelineOf, HISTORY_SHOWS } from "./record/timeline";
export { dayOf } from "./record/calendar";
export type { SpaceState, AreaView, IdeaView, KeyPointView, AttemptView, LessonRef, CheckView, CardRead } from "./record/replay";
export { ideaIn } from "./record/replay";
export type { NoteRef, Note, NoteVersion } from "./notes/notes";
export type * from "./types";

export type { HomeSummary } from "./record/home";
export type * from "./ids";
export { isId, newId } from "./ids";
export type { Port, RecordFiles, DeviceFiles, DirEntry, ModelsPort, ProviderId, ProviderStatus, ProviderState, ProviderPatch, ModelInfo, ModelChoice, ModelErrorCode, Tier, Tiers, ChatMessage, CompleteRequest, Completion, ProviderUsage, UsageFact, UsageWindow } from "./port";
export { PROVIDER_IDS, TIERS } from "./port";
export type { UpdateStatus, UpdatesOff, UpdatesPort } from "./port";
export { updateLine } from "./device/updates";
export { listed } from "./content/steps";
export { CAPABILITIES, DIAGRAM_KINDS, MAX_DIAGRAM_CHARS, cleanDiagram, diagramProblem, repairMarkdown } from "./content/rich";
export type { UpdateLine } from "./device/updates";
export { ModelError, providersInUse, toModelError } from "./models/models";
export { learnerMessage } from "./learner-message";
export type { Models, AskOptions } from "./models/models";
export type { TaskCalls } from "./models/call-log";

export { createWorkspace } from "./workspace/workspace";
export type { Workspace, Snapshot, Editing, SpaceView, HomeView, HistoryRead, ArchivedSpace } from "./workspace/workspace";
export type { Route, HistoryRoute, SettingsSection } from "./workspace/route";
export { historyRoute } from "./workspace/route";
export type { SpaceWork, SpaceWorkApi, NewSpaceState, OpeningState, AddingState, DraftArea, Tidied, WorkError } from "./spaces/spaces";
export { ADD_LIMITS, newAreaProblem, newIdeaProblem } from "./spaces/spaces";
export type { IdeaDraft } from "./drafting";
export { AREA_NAMED, AREA_SPLIT_MARKER, IDEA_MARKER, IDEA_SPLIT_MARKER, OVERVIEW_MARKER, REDRAFT_MARKER, SPACE_MARKER, SPACE_SPLIT_MARKER } from "./drafting";
export { SORTS, validSort } from "./sidebar/order";
export type { SortId } from "./sidebar/order";
export { MIN_WIDTH, MAX_WIDTH, DEFAULT_WIDTH, clampWidth } from "./sidebar/store";
export { pickerRows, stepRow, choosable, isInFolder } from "./sidebar/folders";
export type { Folder, Folders, PickerRow, DropTarget, Entry } from "./sidebar/folders";
export { GROUPS, search, flatten, runs, words } from "./spaces/search";
export type { SearchItem, SearchTarget, SearchGroup, Section, Hit, Snippet } from "./spaces/search";
export { THEMES, TEXT_SIZES, WIDTHS, WINDOW_BUTTONS, resolveTheme, resolveMotion, windowFrame } from "./device/appearance";
export type { Appearance } from "./device/appearance";
export { GUIDES, providerName, isPlan, showLink, statusLine, planAdvice, connectSteps, openaiChange } from "./models/providers";
export type { Step, Tone } from "./models/providers";
export { TIER_INFO, tierMenu, tierSummary, sameChoice, isModel, levelsOf, shortModel } from "./models/tiers";
export type { TierMenu, ModelEntry } from "./models/tiers";
export { TASK_GROUPS, assemble, fixedPart, CONTRACT_HEAD } from "./models/tasks";
export type { About, CallWords, TaskId, TaskInfo, TaskTable, TaskGroup, SystemPrompt } from "./models/tasks";
export { TASKS } from "./tasks";
export { MAX_INSTRUCTIONS } from "./models/task-settings";
export type { TaskModel, TaskSetting, TaskSettings } from "./models/task-settings";
export { DEFAULT_WORK_SETTINGS } from "./models/model-work-settings";
export type { WorkSettings } from "./models/model-work-settings";
export { chosenKey, countLine, modelName, unreachable } from "./models/customize";
export type { TaskRow, TaskChoice } from "./models/customize";
export type { ShellPort, StorageInfo, AppInfo, Platform } from "./port";

export { icons, whenIconsLoaded, iconsLoaded, NO_ICON, iconOf, iconShortlist, chosenIcon, chosenHue, newSpaceColour, styleOf, searchIcons } from "./look/style";
export { HUES, DEFAULT_HUE, hueOf, colourOfHue, fallbackColour } from "./record/colour";
export type { IconEntry, Style } from "./look/style";
export { checkTap, layoutTap, tapAnswer, tapGrade, startingAnswer, answerOf, validateTapQuestion, blankMark, blanksOf, numberedDiagram, isPairing } from "./learning/taps";
export { checkFill, fillAnswer, promptParts, unreadableGaps, validateFillQuestion } from "./learning/fill";
export type { FillResult, GapResult } from "./learning/fill";
export { kindOf } from "./learning/kinds";
export type { QuestionKind } from "./learning/kinds";
export type { TapResult, TapLayout, DraftAnswer, OptionMark } from "./learning/taps";
export type { RandomPort } from "./port";
export type { Notebook, NotebookView, CardView, Choice } from "./notes/notebook";
export { recentRead } from "./notes/reads";
export { PANEL_WIDTH } from "./notes/notes-device";
export type { Camera, SpaceViews, SpaceViewState } from "./spaces/space-view";
export { coverOf } from "./notes/notes-cover";
export type { CoverPage } from "./notes/notes-cover";
export type { Recent } from "./notes/reads";
export { firstLine, bodyOf } from "./notes/note-text";
export type { ExportFile } from "./port";
export { learningOf, nextNewIdea, nextNewIdeas } from "./learning";
export type { SpaceLearning, IdeaStanding, PointStanding, Level } from "./learning";
export { DEFAULT_RULES } from "./learning/rules";
export type { Rules } from "./learning/rules";
export { resetsIn, tone, usedText, windowName, windowUse } from "./models/usage";
export { waitedFor, canRetry, createActivity, doneLine, endedBetween, RECENT_KEPT } from "./models/activity";
export type { Activity, ActivityView, CallOutcome, CallTrack, ModelCall, QueuedCall } from "./models/activity";
export { createLessons, lessonIsReady } from "./study/lessons";
export type { Lessons, LessonState, LessonError, LessonsDeps } from "./study/lessons";
export { createTeaching, BANK_MARKER, REFILL_MARKER, WHOLE_MARKER, LESSON_MARKER, CHECK_MARKER, BANK_TASK, REFILL_TASK, WHOLE_TASK, LESSON_TASK, CHECK_TASK } from "./teaching";
export type { Teaching, LessonPreview } from "./teaching";
export { nextQuestion, refillNeed, runningOut, needOf, needsWhole, spentTransfers, MIN_TYPES } from "./learning/bank";
export type { Teaching as TeachingWrite, TeachingQuestion, WrongRef } from "./record/space";

export { markFromTicks, overallWord, selfMarks, selfGrade, MARK_WORDS } from "./learning/marks";
export type { OverallWord, SelfMark, MarkedPoint } from "./learning/marks";
export { gradeAnswers, GRADE_TASK, GRADE_MARKER, readDraft, writeDraft, clearDraft, dispute, report as reportObjection } from "./grading";
export { NOTE_MAX as REPORT_NOTE_MAX, cleanNote } from "./record/note";
export type { GradeAsk, Graded, GradedPoints, Objection } from "./grading";
export { createGrader, waitingIn } from "./study/grader";
export type { Grader, GraderState, GraderDeps, Waiting } from "./study/grader";
export { quoted, succeeded, readAnswer } from "./learning/evidence";
export type { Outcome } from "./learning/evidence";
export type { Offer, Proposable, Proposal, ProposalPart, SplitsApi, SplitsState, SplitsError } from "./spaces/splits";
export { offerKey } from "./learning/size";
export { createStudy } from "./study/study";
export { createTutor, ABOUT_SELECTION, ASK_MARKER, COMPARE_MARKER, EXPLAIN_MARKER, ASK_TASK, COMPARE_TASK, EXPLAIN_TASK, MAX_PASSAGE_CHARS, passageOf } from "./tutor";
export type { AboutSelection, Tutor, TutorState, TutorContext } from "./tutor";
export type { Study, IdeaSession, RoundEnd, Step as StudyStep, Ask, Tag } from "./study/study";
export type { Plan, PlanDot, PlanGroup, PlanGroupKind, PlanWhat, Look } from "./study/plan";
export type { PointResult, MarkPoint } from "./study/answers";
export { createSittings } from "./study/sittings";
export type { Sittings, SittingState, SittingStep, SittingPart, BeginOptions, Chosen, Intent, Close } from "./study/sittings";
export type { Sit } from "./study/study";

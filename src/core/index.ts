/**
 * The core's public face. The UI imports from here only. The core holds the
 * learning record and its rules and reaches the outside world only through
 * the `Port` it is given.
 */
import { summariseHome, type HomeSummary } from "./home";
import { createModels, type Models } from "./models";
import { createActivity } from "./activity";
import type { Port } from "./port";
import { openRecord, type LearningRecord } from "./record";

export interface Core {
  homeSummary(): Promise<HomeSummary>;
  /** Opens the learning record, making it (and this device's id) if the folder is new. */
  openRecord(): Promise<LearningRecord>;
  /** Replies from language models. */
  readonly models: Models;
}

export function createCore(port: Port): Core {
  return { homeSummary: () => summariseHome(port), openRecord: () => openRecord(port), models: createModels(port.models, port.device, createActivity(port.clock)) };
}

export { RecordError } from "./record";
export type { LearningRecord, SpaceEntry, NewSpace, BridgeView, SpaceHandle } from "./record";
export type { HistoryEntry, HistoryDay, HistoryKind } from "./history";
export { groupByDay, activityGrid } from "./history";
export { dayOf } from "./calendar";
export type { SpaceState, AreaView, IdeaView, KeyPointView, AttemptView, LessonRef, CheckView, CardRead } from "./replay";
export type { NoteRef, Note, NoteVersion } from "./notes";
export type * from "./types";

export type { HomeSummary } from "./home";
export type * from "./ids";
export { isId, newId } from "./ids";
export type { Port, RecordFiles, DeviceFiles, DirEntry, ModelsPort, ProviderId, ProviderStatus, ProviderState, ProviderPatch, ModelInfo, ModelChoice, ModelErrorCode, Tier, Tiers, ChatMessage, CompleteRequest, Completion, ProviderUsage, UsageFact, UsageWindow } from "./port";
export { PROVIDER_IDS, TIERS } from "./port";
export type { UpdateStatus, UpdatesOff, UpdatesPort } from "./port";
export { updateLine } from "./updates";
export { listed } from "./steps";
export { CAPABILITIES, DIAGRAM_KINDS, MAX_DIAGRAM_CHARS, cleanDiagram, diagramProblem, repairMarkdown } from "./rich";
export type { UpdateLine } from "./updates";
export { ModelError, providersInUse, toModelError } from "./models";
export type { Models, AskOptions } from "./models";

export { createWorkspace } from "./workspace";
export type { Workspace, Snapshot, Route, Editing, SettingsSection, SpaceView, SpaceBridge, HomeView, ArchivedSpace } from "./workspace";
export type { SpaceWork, SpaceWorkApi, NewSpaceState, OpeningState, DraftArea, WorkError } from "./spaces";
export type { IdeaDraft } from "./drafting";
export { AREA_SPLIT_MARKER, IDEA_SPLIT_MARKER, OVERVIEW_MARKER, REDRAFT_MARKER, SPACE_MARKER, SPACE_SPLIT_MARKER } from "./drafting";
export { SORTS, validSort } from "./sidebar/order";
export type { SortId } from "./sidebar/order";
export { MIN_WIDTH, MAX_WIDTH, DEFAULT_WIDTH, clampWidth } from "./sidebar/store";
export { pickerRows, stepRow, choosable, isInFolder } from "./sidebar/folders";
export type { Folder, Folders, PickerRow, DropTarget, Entry } from "./sidebar/folders";
export { GROUPS, search, flatten, runs, words } from "./search";
export type { SearchItem, SearchTarget, SearchGroup, Section, Hit, Snippet } from "./search";
export { THEMES, TEXT_SIZES, WIDTHS, WINDOW_BUTTONS, resolveTheme, resolveMotion, windowFrame } from "./appearance";
export type { Appearance } from "./appearance";
export { GUIDES, providerName, isPlan, showLink, statusLine, planAdvice, connectSteps, openaiChange } from "./providers";
export type { Step, Tone } from "./providers";
export { TIER_INFO, tierMenu, tierSummary, sameChoice, isModel, levelsOf, shortModel } from "./tiers";
export type { TierMenu, ModelEntry } from "./tiers";
export { TASKS, TASK_GROUPS, taskInfo, assemble, fixedPart, instructionsTask, CONTRACT_HEAD } from "./tasks";
export type { TaskId, TaskInfo, TaskGroup, SystemPrompt } from "./tasks";
export { MAX_INSTRUCTIONS } from "./task-settings";
export type { TaskModel, TaskSetting, TaskSettings } from "./task-settings";
export { taskRows, taskModelMenu, chosenKey, countLine, modelName, checkWarning, unreachable } from "./customize";
export type { TaskRow, TaskChoice } from "./customize";
export type { ShellPort, StorageInfo, AppInfo, Platform } from "./port";

export { icons, whenIconsLoaded, iconsLoaded, NO_ICON, HUES, DEFAULT_HUE, hueOf, colourOfHue, iconOf, iconShortlist, chosenIcon, chosenHue, newSpaceColour, fallbackColour, styleOf, searchIcons } from "./style";
export type { IconEntry, Style } from "./style";
export { checkTap, layoutTap, tapAnswer, tapGrade, startingAnswer, answerOf, validateTapQuestion, blankMark, blanksOf, numberedDiagram, isPairing } from "./learning/taps";
export { checkFill, fillAnswer, promptParts, unreadableGaps, validateFillQuestion } from "./learning/fill";
export type { FillResult, GapResult } from "./learning/fill";
export { kindOf } from "./learning/kinds";
export type { QuestionKind } from "./learning/kinds";
export type { TapResult, TapLayout, DraftAnswer, OptionMark } from "./learning/taps";
export type { RandomPort } from "./port";
export type { Notebook, NotebookView, CardView, Choice } from "./notebook";
export { READ_WINDOW_MS, HINT_TEXT, recentRead } from "./reads";
export { PANEL_WIDTH } from "./notes-device";
export type { Camera, SpaceViews, SpaceViewState } from "./space-view";
export { coverOf } from "./notes-cover";
export type { CoverPage } from "./notes-cover";
export type { Recent } from "./reads";
export { firstLine, bodyOf } from "./note-text";
export type { ExportFile } from "./port";
export { learningOf, nextNewIdea } from "./learning";
export type { SpaceLearning, IdeaStanding, PointStanding, Level } from "./learning";
export { DEFAULT_RULES } from "./learning/rules";
export type { Rules } from "./learning/rules";
export { resetsIn, tone, usedText, windowName, windowUse } from "./usage";
export { askedFor, callLine, canRetry, createActivity, doneLine, endedBetween, RECENT_KEPT } from "./activity";
export type { About, Activity, ActivityView, CallOutcome, CallTrack, ModelCall } from "./activity";
export { createLessons, lessonIsReady, nextNewIdeas, MAX_AT_ONCE } from "./lessons";
export type { Lessons, LessonState, LessonError, LessonsDeps } from "./lessons";
export { createTeaching, BANK_MARKER, REFILL_MARKER, WHOLE_MARKER, LESSON_MARKER, CHECK_MARKER, BANK_TASK, REFILL_TASK, WHOLE_TASK, LESSON_TASK, CHECK_TASK } from "./teaching";
export type { Teaching, LessonPreview } from "./teaching";
export { nextQuestion, refillNeed, needOf, needsWhole, spentTransfers, MIN_TYPES } from "./learning/bank";
export type { Teaching as TeachingWrite, TeachingQuestion, WrongRef } from "./space";

export { markFromTicks, overallWord, selfMarks, selfGrade, MARK_WORDS } from "./learning/marks";
export type { OverallWord, SelfMark, MarkedPoint } from "./learning/marks";
export { gradeAnswers, GRADE_TASK, GRADE_MARKER, readDraft, writeDraft, clearDraft, dispute, report as reportObjection } from "./grading";
export { NOTE_MAX as REPORT_NOTE_MAX, cleanNote } from "./note";
export type { GradeAsk, Graded, GradedPoints, Objection } from "./grading";
export { createGrader, waitingIn } from "./grader";
export type { Grader, GraderState, GraderDeps, Waiting } from "./grader";
export { quoted, succeeded, readAnswer } from "./learning/evidence";
export type { Outcome } from "./learning/evidence";
export type { Offer, Proposable, Proposal, ProposalPart, SplitsApi, SplitsState, SplitsError } from "./splits";
export { offerKey } from "./learning/size";
export { createStudy } from "./study";
export { createTutor, ASK_MARKER, COMPARE_MARKER, EXPLAIN_MARKER, ASK_TASK, COMPARE_TASK, EXPLAIN_TASK } from "./tutor";
export type { Tutor, TutorState, TutorContext } from "./tutor";
export type { Study, IdeaSession, RoundEnd, Step as StudyStep, Ask, Tag, PointResult, MarkPoint } from "./study";
export { createSittings } from "./sittings";
export type { Sittings, SittingState, SittingStep, BeginOptions, Close } from "./sittings";
export type { Sit } from "./study";

/**
 * The platform port: everything the core needs from the outside world, as
 * interfaces. The core imports this file and nothing platform-specific; each
 * platform (Electron's main process now, Capacitor later, a fake in tests)
 * supplies an implementation.
 *
 * Hides: where files live and how they are written. Paths here are relative to
 * the root of the files object they are given to, using "/" on every platform;
 * the core never sees an absolute path, so it cannot name anything outside a root.
 *
 * The record's side has no `remove`, no `exists` and no unconditional write, so
 * the core cannot overwrite or delete a record file by construction: a record
 * file is appended to (logs), written once (content-addressed files, the
 * record's marker), or replaced only if it is still what the writer read
 * (notes). The one exception is erasure, and it is narrow: `eraseSpace` takes a
 * Space's id (never a path) and removes that Space's folder whole, only for a
 * Space that is archived or already marked erased (erase.ts). The device folder is
 * this device's own and keeps the plain operations.
 *
 * Errors are defined out of existence where the caller could not do anything
 * useful with them: a missing file reads as `null`, a missing folder lists as
 * empty. Real failures (permissions, a full disk, a path that escapes the
 * root) reject.
 */

/** What the file system says about one path. */
export interface Stat {
  readonly kind: "file" | "dir";
  /** Bytes; 0 for a folder (a folder's size means nothing here). */
  readonly size: number;
  /** Last modified, whole milliseconds since the Unix epoch. */
  readonly modified: number;
}

export interface DirEntry extends Stat {
  readonly name: string;
}

/**
 * A file as an editor read it: its `Stat` and the hash of its text (the first
 * 128 bits of the SHA-256 of its UTF-8, as 32 lowercase hex characters). Size
 * and modified time alone are not enough: a coarse file system (FAT keeps two
 * seconds) or a sync tool that preserves times can change a file's content
 * without changing either.
 */
export type FileVersion = Stat & { readonly hash: string };

/** What a conditional write requires of the file: not there at all, or exactly as this version says. */
export type Expect = "absent" | FileVersion;

export interface RecordFiles {
  /** The file's text, or `null` if there is no such file. */
  readText(path: string): Promise<string | null>;
  /** The folder's entries sorted by name; empty if there is no such folder. */
  list(path: string): Promise<DirEntry[]>;
  /** The path's kind, size and modified time, or `null` if there is nothing there. */
  stat(path: string): Promise<Stat | null>;
  /**
   * Adds `text` to the end of the file, creating it and its folders. If the
   * file does not end in a newline (a torn last line), starts a new line
   * first, so appended text never joins a torn one. Flushed before it
   * resolves. For logs.
   */
  appendText(path: string, text: string): Promise<void>;
  /**
   * Writes the file whole (a crash never leaves half a file), but only if it
   * is as `expect` says; returns false, writing nothing, if it was not.
   * "absent": content-addressed files, a new note, the record's marker.
   * A `FileVersion`: a note the editor read. The adapter checks just before the
   * file is put in place, so a sync that arrived since the read is not
   * overwritten (no file system offers a true compare-and-swap; the window is
   * milliseconds against a sync tool's seconds).
   */
  writeText(path: string, text: string, expect: Expect): Promise<boolean>;
  /**
   * Erases a Space: makes sure the record-wide marker `erased/<space>.json` is
   * there, then removes `spaces/<space>/` and everything in it. A marker is
   * written only for a Space whose own logs show it archived, deleted or
   * retired; with one there already the folder is removed whatever this
   * device's logs say (another device erased it). Rejects, touching nothing,
   * "INVALID" for what is not a Space id, "NOT_ARCHIVED" for a Space its logs
   * do not show gone, "NEWER" for one whose logs hold a line from a newer
   * Jukpo, "STILL_READ" for one a Space it was split or merged into (not yet
   * marked) still reads, and "MARKER_DAMAGED" when its marker file is there
   * but is not exactly a marker. From the marker on, every write into the
   * Space's folder rejects "ERASED", and a write under `erased/` always
   * rejects "DENIED": only this makes a marker.
   * The rule is erase.ts's, shared by every adapter.
   */
  eraseSpace(space: string): Promise<void>;
}

export interface DeviceFiles extends Omit<RecordFiles, "writeText" | "eraseSpace"> {
  /** Replaces the file whole or not at all. Creates parent folders. */
  writeText(path: string, text: string): Promise<void>;
  /** Removes a file or folder tree. Succeeds if it is already gone. */
  remove(path: string): Promise<void>;
}

export interface ClockPort {
  /** Milliseconds since the Unix epoch. */
  now(): number;
  /** The device's offset from UTC at `at`, in minutes, east positive (UTC-4 is -240). */
  utcOffset(at: number): number;
}

export interface RandomPort {
  /** `count` random bytes, from a cryptographic source on a device and a seeded one in tests. */
  bytes(count: number): Uint8Array;
}

/**
 * The four places a reply can come from, in the order they are listed: a Google AI, Claude or ChatGPT plan through the
 * person's own CLI, or any OpenAI-compatible server.
 */
export const PROVIDER_IDS = ["antigravity", "claude", "codex", "openai"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/**
 * The providers that are a plan: reached through the person's own CLI, signed in there, with an install guide
 * (`GUIDES`).
 */
export const PLAN_IDS = ["antigravity", "claude", "codex"] as const satisfies readonly ProviderId[];
export type PlanId = (typeof PLAN_IDS)[number];
export const isPlan = (id: ProviderId): id is PlanId => PLAN_IDS.some((plan) => plan === id);

/** How demanding a request is: which of the three saved models answers it. */
export const TIERS = ["fast", "standard", "deep"] as const;
export type Tier = (typeof TIERS)[number];

/**
 * How a provider stands: "off" (the learner turned it off), "not-installed"
 * (its CLI was not found), "signed-out", "needs-setup" (an API with no
 * address), "error" (it was asked and did not answer sensibly; `detail` says
 * why), "checking" (enabled, not yet asked), "available".
 */
export type ProviderState = "available" | "off" | "not-installed" | "signed-out" | "needs-setup" | "error" | "checking";

export interface ModelInfo {
  /** What `setTier` and a reply name the model by; opaque (Codex's carries its thinking level). */
  readonly id: string;
  /** What a person reads: "GPT-5.5 (Low)". */
  readonly name: string;
  /**
   * For a model offered at several thinking levels, each level its own entry: `model` is the model's name without the
   * level ("GPT-5.5"), the same in each of its entries, and `level` this entry's as a person reads it ("Low"). A
   * provider lists a model's levels lowest first. Absent for a model with no levels.
   */
  readonly thinking?: { readonly model: string; readonly level: string };
}

export interface ProviderStatus {
  readonly id: ProviderId;
  readonly name: string;
  readonly enabled: boolean;
  readonly state: ProviderState;
  /** The models it offers; empty unless `available`. */
  readonly models: readonly ModelInfo[];
  /** Why, for `error`; a hint for `needs-setup`. Never an absolute path. */
  readonly detail: string | null;
  /** "email · plan" for a plan that is available and says who it is. */
  readonly account: string | null;
  /** The API's address; only for `openai`, else null. */
  readonly baseUrl: string | null;
  /** Whether a key is kept; only for `openai`, else null. The key itself never comes back. */
  readonly hasKey: boolean | null;
}

/**
 * What `setProvider` may change. `apiKey` is write-only ("" forgets it); `baseUrl` and `apiKey` are for `openai` only.
 */
export interface ProviderPatch {
  readonly enabled?: boolean;
  readonly baseUrl?: string;
  readonly apiKey?: string;
}

/**
 * A model's id as a provider names it ("sonnet", "gpt-5.5@high", "meta-llama/Llama-3-8B", "llama3:8b"): a letter or
 * digit, then letters, digits and . _ : @ / [ ] -, at most 200 in all. No space, line break or leading "-", so an id
 * cannot be read as a command-line option or forge a line of a log. The bridge, the models adapter and the task
 * settings all check it.
 */
export const isModelId = (x: unknown): x is string =>
  typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9._:@/[\]-]{0,199}$/.test(x);

export interface ModelChoice {
  readonly provider: ProviderId;
  readonly model: string;
}

/** The model each tier uses; null is a tier with none chosen. */
export type Tiers = Readonly<Record<Tier, ModelChoice | null>>;

export interface ChatMessage {
  readonly role: "user" | "assistant";
  readonly content: string;
}

export interface CompleteRequest {
  /**
   * The model that answers. The core has already chosen it (models.ts: the task's own choice, else its tier, else
   * Standard's).
   */
  readonly model: ModelChoice;
  readonly system: string;
  readonly messages: readonly ChatMessage[];
  /** Ask for one JSON value and nothing else. */
  readonly json?: boolean;
  /**
   * Whether its thoughts may be shown to the learner (the core says so from the task's row); absent: never. The main
   * process sends thoughts only when the learner allows them too.
   */
  readonly thoughts?: boolean;
  /** An opaque label for the workload, from the section that asks; never sent to a provider. */
  readonly task: string;
  /**
   * The tier whose model answers, or "own" for a task's own model: a label for the call log only, never sent to a
   * provider and never used to choose the model (`model` is that).
   */
  readonly tier?: Tier | "own";
}

/**
 * What went wrong with a reply, as the first word of an error's message ("SIGNED_OUT: ..."): the one list a code is
 * read back from (models/model-error.ts).
 */
export const MODEL_ERROR_CODES = [
  "NO_MODEL",
  "OFF",
  "NOT_INSTALLED",
  "SIGNED_OUT",
  "NEEDS_SETUP",
  "STOPPED",
  "TIMEOUT",
  "INVALID",
  "FAILED",
] as const;
export type ModelErrorCode = (typeof MODEL_ERROR_CODES)[number];

/**
 * What a reply is doing, coarsely: "thinking" or "working" (the model has shown it is at it, but has written no text
 * yet) or "writing" (text is coming), and the seconds since the call began. Never any content.
 */
export interface ModelStatus {
  readonly phase: "thinking" | "working" | "writing";
  readonly seconds: number;
  /**
   * What the model has thought so far, as plain text, only its last `THOUGHTS_CAP` characters: present only when the
   * learner allows it (`ModelsPort.showThinking`) and the task is one whose thoughts may be shown. Shown, never kept:
   * not stored, logged or exported.
   */
  readonly thoughts?: string;
}

/**
 * One limit of a plan, as its provider reports it: how much of the window is used and when it starts again. Nothing
 * here is worked out by Jukpo: a value the provider did not give is null, never a guess.
 */
export interface UsageWindow {
  /** How long the window is, in minutes (300 for five hours, 10080 for a week); null if the provider did not say. */
  readonly minutes: number | null;
  /** What the window is limited to, in the provider's words ("Opus"); null for the plan as a whole. */
  readonly scope: string | null;
  /** How much of it is used, 0 to 100. */
  readonly usedPercent: number;
  /** When it starts again, in milliseconds since the Unix epoch; null if the provider did not say. */
  readonly resetsAt: number | null;
}

/** Another fact a provider reports about its plan, as a label and a value in its own terms ("Credits", "12.50"). */
export interface UsageFact {
  readonly label: string;
  readonly value: string;
}

/** What a provider reports about its plan's usage, read without sending a prompt. */
export interface ProviderUsage {
  readonly id: ProviderId;
  /** The plan's name as the provider gives it ("max", "plus"); null if it did not say. */
  readonly plan: string | null;
  /** The plan's limits; null when the provider reports none (or is off, signed out, or has no such thing). */
  readonly windows: readonly UsageWindow[] | null;
  /** Other facts it reports (credits left, extra usage on or off); empty if none. */
  readonly facts: readonly UsageFact[];
  /** When it was read, in milliseconds since the Unix epoch; null if it has not been read. */
  readonly at: number | null;
}

/** The most of a reply's thoughts that cross to the window: the last this many characters. */
export const THOUGHTS_CAP = 4000;

/** One reply under way. */
export interface Completion {
  /** The whole text, once the reply ends; rejects with a `ModelErrorCode` message. */
  readonly result: Promise<string>;
  /**
   * Ends the reply now: the provider's process or connection is closed and `result` rejects with STOPPED. A no-op after
   * the end.
   */
  stop(): void;
}

/**
 * Language models. Fixed operations only: the caller never names a command,
 * an argument, a path or a URL. Hides: which CLI or server answers, how each
 * is found, signed in and asked, where the settings and the API key are kept
 * (the key never comes back), one deadline per reply, and that the CLIs run
 * in a folder of Jukpo's own with no tools.
 */
export interface ModelsPort {
  /**
   * Every provider, in a fixed order. With `check`, asks each one that is on
   * how it stands (seconds; all at once) and returns the answers; without, what
   * was last found.
   */
  providers(check?: boolean): Promise<ProviderStatus[]>;
  /**
   * Turns a provider on or off, or sets the API's address or key. Rejects with INVALID for an address that is not
   * http(s) or a field the provider does not have.
   */
  setProvider(id: ProviderId, patch: ProviderPatch): Promise<void>;
  /**
   * Signs in through the provider's own browser flow (claude, codex, antigravity); resolves when it finished, rejects
   * with TIMEOUT or FAILED.
   */
  signIn(id: PlanId): Promise<void>;
  tiers(): Promise<Tiers>;
  /** Chooses a tier's model; null clears it. */
  setTier(tier: Tier, choice: ModelChoice | null): Promise<void>;
  /**
   * Whether a reply's thoughts may be shown (per device; on unless turned off). Off, no thought text leaves the main
   * process.
   */
  showThinking(): Promise<boolean>;
  setShowThinking(on: boolean): Promise<void>;
  /**
   * What each provider reports about its plan's usage (`ProviderUsage`), in the providers' order. Never sends a prompt.
   * What was read lately is returned as it is; an older reading, or one older than the last reply on that provider, is
   * read again first. Only the providers in `inUse` (those a tier or a task points at) are read; the others answer with
   * what was last read. `refresh` names a provider to read again now (no more than twice a minute).
   */
  usage(inUse: readonly ProviderId[], refresh?: ProviderId): Promise<ProviderUsage[]>;
  /**
   * One reply; `onText` gets each piece as it is written, `onStatus` what the model is doing meanwhile (about once a
   * second until text comes).
   */
  complete(
    request: CompleteRequest,
    onText: (text: string) => void,
    onStatus?: (status: ModelStatus) => void,
  ): Completion;
}

export type Platform = "macos" | "windows" | "linux";

export interface AppInfo {
  readonly version: string;
  readonly platform: Platform;
}

/**
 * Where the record is kept, for the Storage page. `inUse` and `where` are
 * shown to the learner and never handed back: nothing here can name a place to
 * the platform.
 */
export interface StorageInfo {
  /** The record folder in use now. */
  readonly inUse: string;
  /**
   * A folder chosen to be used from the next start, and what that start will do with it ("refused": nothing, the record
   * stays); null if none was chosen.
   */
  readonly next: {
    readonly where: string;
    readonly how: "uses-existing" | "copies" | "copies-into-jukpo" | "refused";
  } | null;
  /** Why the record cannot be opened, if it cannot. Then only a folder that already holds a record can be chosen. */
  readonly problem: string | null;
  /**
   * What happened to a move at the start (it failed and the record stayed where it was), to say once; null if nothing.
   */
  readonly notice: string | null;
  /** What fixes the record's place, so it cannot be changed here ("JUKPO_HOME"); null when the learner chooses. */
  readonly fixedBy: "JUKPO_HOME" | null;
}

/**
 * One Markdown file of an export: a name ending in ".md", flat or in one folder of the export ("Stoicism/space.md"),
 * and its text.
 */
export interface ExportFile {
  readonly name: string;
  readonly text: string;
}

/**
 * The window's own fixed operations: what the learner can do that only the
 * platform can. No operation takes a command, a path or a URL; each names what
 * it does. Hides: the clipboard, the system browser and file manager, the
 * folder picker (the choice stays in the main process: the picker returns what
 * it will do, never something to be passed back), and where the record is.
 */
export interface ShellPort {
  about(): Promise<AppInfo>;
  /**
   * Puts a CLI provider's install command for this computer's system on the clipboard; the main process picks the
   * command, so the renderer cannot put anything else there.
   */
  copyInstallCommand(provider: PlanId): Promise<void>;
  /** Opens a CLI provider's install guide in the system browser. */
  openGuide(provider: PlanId): Promise<void>;
  storage(): Promise<StorageInfo>;
  /**
   * Opens the system's folder picker; the choice is kept to be used from the next start. Null if the learner cancelled.
   */
  chooseRecordFolder(): Promise<StorageInfo | null>;
  /** Forgets a folder chosen for the next start: the record stays where it is. */
  cancelRecordFolder(): Promise<StorageInfo>;
  /** Shows the record folder in the system's file manager. */
  openRecordFolder(): Promise<void>;
  /**
   * Opens the system's folder picker and writes `files` into a new folder called `folder` inside the one chosen (a
   * number is added to the name if one is there already; nothing existing is overwritten). Returns where they went,
   * for display, or null if the learner cancelled. The renderer chooses names and text, never a place.
   */
  exportNotes(folder: string, files: readonly ExportFile[]): Promise<string | null>;
}

/** Why updating is off in this build: the words for each are the About page's (`updateLine` in updates.ts). */
export type UpdatesOff = "unpackaged" | "unsigned" | "linux-off" | "package-type" | "updater-missing";

/** Where updating stands. `failed` carries no detail: a cause could name a path or an address. */
export type UpdateStatus =
  | { readonly state: "off"; readonly why: UpdatesOff }
  | { readonly state: "idle" }
  | { readonly state: "checking" }
  | { readonly state: "current" }
  | { readonly state: "downloading"; readonly version: string }
  | { readonly state: "ready"; readonly version: string }
  | { readonly state: "failed" };

/**
 * Updating the app itself, three fixed operations. Where updates come from is
 * the main process's own (the project's releases); nothing here takes an
 * address, a version or a file. Hides: the updater library, whether this build
 * may update at all (packaged, signed, an installer that can replace itself),
 * and the download, which starts by itself once a newer version is found.
 */
export interface UpdatesPort {
  status(): Promise<UpdateStatus>;
  /**
   * Looks for a newer version now. Answers when the look is over; a download it starts goes on, and `status` shows it.
   * Does nothing when updates are off.
   */
  check(): Promise<UpdateStatus>;
  /** Restarts into the downloaded version. Does nothing unless the status is `ready`. */
  restart(): Promise<void>;
}

/**
 * The window's life. `beforeClose` registers what must finish before the window
 * goes (saving what was typed): the platform asks for it on close, waits a short,
 * bounded time, and closes. Nothing here takes a path or a command.
 *
 * The rest is for a window with no system frame, where the app draws the buttons
 * (the appearance's `windowButtons`, Linux only): five fixed operations on this
 * one window, and the state they change. `close` is the system's own close, so it
 * goes through the same save-before-close as any other. Hides: that the frame is
 * made once, at start, from the device's settings, and which window is meant.
 */
export interface WindowPort {
  beforeClose(handler: () => Promise<void>): void;
  /** Whose buttons this window has: "own" only if it was made without a system frame. */
  frame(): Promise<"system" | "own">;
  minimize(): Promise<void>;
  /** Maximises, or restores if it is maximised. */
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  /** Calls `handler` whenever the window becomes maximised or restored; returns how to stop. */
  onMaximized(handler: (maximized: boolean) => void): () => void;
}

/**
 * The window's right-click menu, as far as the page has a say in it: its two
 * entries for a selection the tutor may be asked about. The page says whether
 * its selection is one (a boolean, nothing else) and is told which entry was
 * chosen; the menu itself, and everything else in it, is the system's.
 */
export interface MenuPort {
  /**
   * Whether the page's selection may be asked about now: while it is, the menu over selected text offers "Ask about
   * this" and "Explain this simpler" above Copy.
   */
  askable(on: boolean): Promise<void>;
  /** Calls `handler` when one of those two entries is chosen; returns how to stop. */
  onAboutSelection(handler: (what: "ask" | "explain") => void): () => void;
}

/** What a platform adapter provides to the core. */
export interface Port {
  /**
   * The learning record's folder: the part a person may sync. May be far from
   * the device folder, and the core never sees either path.
   */
  readonly record: RecordFiles;
  /** This device's own folder (its id, drafts, cache): never synced, never inside `record`. */
  readonly device: DeviceFiles;
  readonly clock: ClockPort;
  readonly random: RandomPort;
  /**
   * A hash of the operating system's machine id, the same on every call on
   * one computer and different on another: how the core notices that a
   * device folder was copied to a second machine.
   */
  machine(): Promise<string>;
  readonly models: ModelsPort;
  readonly shell: ShellPort;
  readonly updates: UpdatesPort;
  readonly window: WindowPort;
  readonly menu: MenuPort;
}

/**
 * The platform port: everything the core needs from the outside world, as interfaces that each platform (Electron's
 * main process, a fake in tests) implements. Paths are relative to a files object's root, with "/" everywhere, so the
 * core never names anything outside a root.
 *
 * The record's side has no `remove` and no unconditional write, so the core cannot overwrite or delete a record file:
 * it appends, writes once, or replaces only what it still sees as it read it. The one exception is `eraseSpace`.
 * A missing file reads as `null` and a missing folder lists as empty; real failures reject.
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
   * Adds `text` to the end of the file, creating it and its folders. Starts a new line first if the file ends in a
   * torn line. Flushed before it resolves. For logs.
   */
  appendText(path: string, text: string): Promise<void>;
  /**
   * Writes the file whole (a crash never leaves half a file), but only if it
   * is as `expect` says; returns false, writing nothing, if it was not.
   * The check comes just before the file is put in place; no file system offers a true compare-and-swap, but the gap
   * is milliseconds against a sync tool's seconds.
   */
  writeText(path: string, text: string, expect: Expect): Promise<boolean>;
  /**
   * Erases a Space: writes the record-wide marker `erased/<space>.json`, then removes `spaces/<space>/`. A marker is
   * written only for a Space whose logs show it archived, deleted or retired; with one already there the folder goes
   * whatever this device's logs say. Rejects, touching nothing, with "INVALID", "NOT_ARCHIVED", "NEWER",
   * "STILL_READ" or "MARKER_DAMAGED". From the marker on, writes into the Space's folder reject "ERASED", and any
   * write under `erased/` rejects "DENIED". The rule is erase.ts's, shared by every adapter.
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
 * Where a reply can come from: a Google AI, Claude or ChatGPT plan through the person's own CLI, or an
 * OpenAI-compatible server.
 */
export const PROVIDER_IDS = ["antigravity", "claude", "codex", "openai"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** The providers that are a plan: reached through the person's own CLI, signed in there. */
export const PLAN_IDS = ["antigravity", "claude", "codex"] as const satisfies readonly ProviderId[];
export type PlanId = (typeof PLAN_IDS)[number];
export const isPlan = (id: ProviderId): id is PlanId => PLAN_IDS.some((plan) => plan === id);

/** How demanding a request is: which of the three saved models answers it. */
export const TIERS = ["fast", "standard", "deep"] as const;
export type Tier = (typeof TIERS)[number];

/** How a provider stands; "error" means it was asked and did not answer sensibly (`detail` says why). */
export type ProviderState = "available" | "off" | "not-installed" | "signed-out" | "needs-setup" | "error" | "checking";

export interface ModelInfo {
  /** What `setTier` and a reply name the model by; opaque (Codex's carries its thinking level). */
  readonly id: string;
  /** What a person reads: "GPT-5.5 (Low)". */
  readonly name: string;
  /**
   * For a model offered at several thinking levels, each level its own entry, lowest first. Absent for a model with
   * none.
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
 * Whether `x` is a model's id as a provider names it. No space, line break or leading "-", so an id cannot be read as
 * a command-line option or forge a log line.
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
  /** The model that answers, already chosen by the core (models.ts). */
  readonly model: ModelChoice;
  readonly system: string;
  readonly messages: readonly ChatMessage[];
  /** Ask for one JSON value and nothing else. */
  readonly json?: boolean;
  /**
   * Whether its thoughts may be shown to the learner; absent: never. The main process also needs the learner's leave.
   */
  readonly thoughts?: boolean;
  /** An opaque label for the workload, from the section that asks; never sent to a provider. */
  readonly task: string;
  /** A label for the call log only: never sent to a provider, never used to choose the model. */
  readonly tier?: Tier | "own";
}

/** What went wrong with a reply, as the first word of an error's message ("SIGNED_OUT: ..."). */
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

/** What a reply is doing, coarsely, and the seconds since the call began. Never any content. */
export interface ModelStatus {
  readonly phase: "thinking" | "working" | "writing";
  readonly seconds: number;
  /**
   * The last `THOUGHTS_CAP` characters of what the model has thought, only when the learner allows it. Shown, never
   * kept.
   */
  readonly thoughts?: string;
}

/** One limit of a plan, as its provider reports it. A value the provider did not give is null, never a guess. */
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
  /** Ends the reply now: `result` rejects with STOPPED. A no-op after the end. */
  stop(): void;
}

/**
 * Language models, as fixed operations: the caller never names a command, a path or a URL. Hides which CLI or server
 * answers, how it is signed in and asked, and where the settings and the API key are kept.
 */
export interface ModelsPort {
  /** Every provider, in a fixed order, as it stood when last asked. */
  providers(): Promise<ProviderStatus[]>;
  /** `providers`, after asking each one that is on how it stands now (seconds). */
  checkProviders(): Promise<ProviderStatus[]>;
  /**
   * Turns a provider on or off, or sets the API's address or key. Rejects with INVALID for an address that is not
   * http(s) or a field the provider does not have.
   */
  setProvider(id: ProviderId, patch: ProviderPatch): Promise<void>;
  /** Signs in through the provider's own browser flow; rejects with TIMEOUT or FAILED. */
  signIn(id: PlanId): Promise<void>;
  tiers(): Promise<Tiers>;
  /** Chooses a tier's model; null clears it. */
  setTier(tier: Tier, choice: ModelChoice | null): Promise<void>;
  /** Whether a reply's thoughts may be shown (per device). Off, no thought text leaves the main process. */
  showThinking(): Promise<boolean>;
  setShowThinking(on: boolean): Promise<void>;
  /**
   * What each provider reports about its plan's usage, in the providers' order. Never sends a prompt. A stale reading
   * is read again first, but only for providers in `inUse`. `refresh` forces one provider (at most twice a minute).
   */
  usage(inUse: readonly ProviderId[], refresh?: ProviderId): Promise<ProviderUsage[]>;
  /** One reply; `onText` gets each piece as it is written, `onStatus` what the model is doing meanwhile. */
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

/** Where the record is kept. `inUse` and `where` are shown to the learner and never handed back to the platform. */
export interface StorageInfo {
  /** The record folder in use now. */
  readonly inUse: string;
  /** A folder chosen for the next start, and what that start will do with it ("refused": nothing); null if none. */
  readonly next: {
    readonly where: string;
    readonly how: "uses-existing" | "copies" | "copies-into-jukpo" | "refused";
  } | null;
  /** Why the record cannot be opened, if it cannot. Then only a folder that already holds a record can be chosen. */
  readonly problem: string | null;
  /** A failed move at the start, to say once; null if nothing. */
  readonly notice: string | null;
  /** What fixes the record's place, so it cannot be changed here ("JUKPO_HOME"); null when the learner chooses. */
  readonly fixedBy: "JUKPO_HOME" | null;
}

/**
 * One Markdown file of an export: a name ending in ".md", flat or in one folder ("Stoicism/space.md"), and its text.
 */
export interface ExportFile {
  readonly name: string;
  readonly text: string;
}

/**
 * What the learner can do that only the platform can. No operation takes a command, a path or a URL. Hides the
 * clipboard, the system browser and file manager, and the folder picker (its choice stays in the main process).
 */
export interface ShellPort {
  about(): Promise<AppInfo>;
  /**
   * Puts a CLI provider's install command on the clipboard; the main process picks it, so the renderer cannot put
   * anything else there.
   */
  copyInstallCommand(provider: PlanId): Promise<void>;
  /** Opens a CLI provider's install guide in the system browser. */
  openGuide(provider: PlanId): Promise<void>;
  storage(): Promise<StorageInfo>;
  /** Opens the folder picker; the choice is kept for the next start. Null if the learner cancelled. */
  chooseRecordFolder(): Promise<StorageInfo | null>;
  /** Forgets a folder chosen for the next start: the record stays where it is. */
  cancelRecordFolder(): Promise<StorageInfo>;
  /** Shows the record folder in the system's file manager. */
  openRecordFolder(): Promise<void>;
  /**
   * Opens the folder picker and writes `files` into a new folder called `folder` inside the one chosen (a number is
   * added if the name is taken; nothing existing is overwritten). Returns where they went, or null if cancelled.
   */
  exportNotes(folder: string, files: readonly ExportFile[]): Promise<string | null>;
}

/** Why updating is off in this build. */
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
 * Updating the app itself. Nothing here takes an address, a version or a file. Hides the updater library, whether this
 * build may update at all, and the download, which starts by itself once a newer version is found.
 */
export interface UpdatesPort {
  status(): Promise<UpdateStatus>;
  /**
   * Looks for a newer version now; answers when the look is over, while a download it starts goes on. No-op when
   * updates are off.
   */
  check(): Promise<UpdateStatus>;
  /** Restarts into the downloaded version. Does nothing unless the status is `ready`. */
  restart(): Promise<void>;
}

/**
 * The window's life. `beforeClose` registers what must finish before the window goes (saving what was typed); the
 * platform waits a bounded time for it. The rest is for a window with no system frame (Linux only), and `close` goes
 * through the same save-before-close.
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

/** The page's say in the right-click menu: whether its selection may be asked about, and which entry was chosen. */
export interface MenuPort {
  /**
   * Whether the page's selection may be asked about now; while it is, the menu offers "Ask about this" and "Explain
   * this simpler".
   */
  askable(on: boolean): Promise<void>;
  /** Calls `handler` when one of those two entries is chosen; returns how to stop. */
  onAboutSelection(handler: (what: "ask" | "explain") => void): () => void;
}

/** What a platform adapter provides to the core. */
export interface Port {
  /** The learning record's folder: the part a person may sync. */
  readonly record: RecordFiles;
  /** This device's own folder (its id, drafts, cache): never synced, never inside `record`. */
  readonly device: DeviceFiles;
  readonly clock: ClockPort;
  readonly random: RandomPort;
  /** A hash of the machine id: how the core notices a device folder copied to a second computer. */
  machine(): Promise<string>;
  readonly models: ModelsPort;
  readonly shell: ShellPort;
  readonly updates: UpdatesPort;
  readonly window: WindowPort;
  readonly menu: MenuPort;
}

/**
 * The bridge's one table of sections. It is the only place that knows which port
 * methods cross the process boundary, under which channel names, and what
 * arguments each takes, and it drives all three ends: the preload builds
 * `window.jukpo` from it (`expose`), the main process answers every entry and
 * nothing else (serve.ts), and `checkArgs` validates every call from the renderer.
 * Each argument type names the TypeScript type it proves (`ArgTypes`), and each
 * section's table must match its port interface's parameter lists: a method added
 * to the port, or an argument whose port type drifts from what is checked here,
 * is a compile error here, so nothing can be exposed unvalidated.
 *
 * Every port is a security boundary (AGENTS.md): fixed operations with typed,
 * validated arguments; never a command, an argument list or a URL chosen by
 * the renderer. Pure (no Node, no Electron) so the sandboxed preload can import it.
 */
import { collisionKey, isReserved, utf8Length } from "../core/notes/export-names";
import { isId } from "../core/ids";
import { PROVIDER_IDS, TIERS, isModelId, type CompleteRequest, type DeviceFiles, type Expect, type ExportFile, type MenuPort, type ModelChoice, type ModelStatus, type ModelsPort, type Port, type ProviderId, type ProviderPatch, type RecordFiles, type ShellPort, type Tier, type UpdatesPort, type WindowPort } from "../core/port";

/**
 * Each argument type, and the type `checkArgs` proves an argument of it to be. "string"; "spaceId": a Space's id and
 * nothing else (s_ and 12 characters of its alphabet); "expect": "absent" or a file version (a kind, a size, a modified
 * time and a content hash); the models port's: "boolean?" (may be left out), "boolean", "provider", "provider?" (a
 * provider, or left out), "providers" (a list of distinct providers), "tier", "patch" (what `setProvider` may change),
 * "choice" (null or a provider and a model), "requestId" (the caller's name for a reply under way), "completion" (a
 * reply's request: a provider and model, the system prompt, the messages, the task, and its tier, a label for the call
 * log only, never used to choose the model); "guided" (a provider with a CLI of its own: an install guide and command,
 * and a sign-in); the shell's: "folder" (the name of a folder an export makes: one safe name, no separators) and
 * "files" (an export's files: names ending in .md, flat or in one folder of the export, and their text). A "?" one is
 * the type of a parameter that may be left out.
 */
interface ArgTypes {
  string: string;
  spaceId: string;
  folder: string;
  files: readonly ExportFile[];
  expect: Expect;
  "boolean?": boolean;
  boolean: boolean;
  provider: ProviderId;
  "provider?": ProviderId;
  providers: readonly ProviderId[];
  tier: Tier;
  patch: ProviderPatch;
  choice: ModelChoice | null;
  requestId: string;
  completion: CompleteRequest;
  guided: Exclude<ProviderId, "openai">;
}
type ArgType = keyof ArgTypes;

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** The argument types that prove exactly `T`: "?" ones for a parameter that may be left out, the others for one that may not. */
type ArgFor<T, Optional extends boolean> = { [K in ArgType]: K extends `${string}?` ? (Optional extends true ? (Same<ArgTypes[K], T> extends true ? K : never) : never) : Optional extends true ? never : Same<ArgTypes[K], T> extends true ? K : never }[ArgType];
/** The argument types of a parameter list, one per parameter (one that may be left out reads as its type or undefined: the "?" says so instead). */
type ArgsFor<P extends readonly unknown[]> = { readonly [K in keyof P]-?: object extends Pick<P, K> ? ArgFor<Exclude<P[K], undefined>, true> : ArgFor<P[K], false> };
/** A section's table for the interface `I`: every method of `I`, with argument types that match its parameters, and no other. */
type TableFor<I> = { readonly [M in keyof I]: I[M] extends (...args: infer P) => unknown ? ArgsFor<P> : never };

/** What each section's calls are, as the port types them: the port's own interfaces, less what does not cross. */
interface SectionPorts {
  record: RecordFiles;
  device: DeviceFiles;
  /** The port's own methods, beside the sections. The clock and random bytes do not cross: the renderer has its own. */
  port: Omit<Port, "record" | "device" | "clock" | "random" | "models" | "shell" | "updates" | "window" | "menu">;
  /** `complete` does not cross as itself: it is the stream below. */
  models: Omit<ModelsPort, "complete">;
  shell: ShellPort;
  updates: UpdatesPort;
  /** `beforeClose` and `onMaximized` are the preload's own, over the close protocol and the `MAXIMIZED` event below. */
  window: Omit<WindowPort, "beforeClose" | "onMaximized">;
  /** `onAboutSelection` is the preload's own, over the `ABOUT_SELECTION_CHOSEN` event below. */
  menu: Omit<MenuPort, "onAboutSelection">;
}

/**
 * A section's streams, as they cross: calls whose answer the main process gives per asking window, so its handler is
 * given that window too. A reply crosses as the caller's request id and the request: the pieces come back as
 * `models:text` events carrying the id (the preload turns them into `onText`), what the model is doing meanwhile as
 * `models:status` events (into `onStatus`), the end as the call's answer; `stop` ends it by id (the preload's
 * `Completion.stop()`). A window can stop only its own replies.
 */
interface SectionStreams {
  models: { complete(id: string, request: CompleteRequest): Promise<string>; stop(id: string): Promise<void> };
}

type SectionTables = { readonly [S in keyof SectionPorts]: { readonly calls: TableFor<SectionPorts[S]> } & (S extends keyof SectionStreams ? { readonly streams: TableFor<SectionStreams[S]> } : unknown) };

/** Every section that crosses, with its methods' argument types. The section's name and the method's make the channel: "record:readText". */
export const SECTIONS = {
  record: {
    calls: {
      readText: ["string"],
      list: ["string"],
      stat: ["string"],
      appendText: ["string", "string"],
      writeText: ["string", "string", "expect"],
      // An id, never a path: the adapter builds the one folder it may remove, and refuses a Space that is not archived.
      eraseSpace: ["spaceId"],
    },
  },
  device: {
    calls: {
      readText: ["string"],
      list: ["string"],
      stat: ["string"],
      appendText: ["string", "string"],
      writeText: ["string", "string"],
      remove: ["string"],
    },
  },
  port: { calls: { machine: [] } },
  models: {
    calls: {
      providers: ["boolean?"],
      setProvider: ["provider", "patch"],
      signIn: ["guided"],
      tiers: [],
      setTier: ["tier", "choice"],
      showThinking: [],
      setShowThinking: ["boolean"],
      usage: ["providers", "provider?"],
    },
    streams: { complete: ["requestId", "completion"], stop: ["requestId"] },
  },
  /**
   * The shell port: fixed operations only. Nothing here takes a path, a command or an address: a link is a provider's
   * name, a folder is chosen in the main process's own picker, and the clipboard is given a provider's name, never text.
   */
  shell: {
    calls: {
      about: [],
      copyInstallCommand: ["guided"],
      openGuide: ["guided"],
      storage: [],
      chooseRecordFolder: [],
      cancelRecordFolder: [],
      openRecordFolder: [],
      exportNotes: ["folder", "files"],
    },
  },
  /** The updates port: three fixed operations; where updates come from is the main process's own. */
  updates: { calls: { status: [], check: [], restart: [] } },
  /**
   * The window's buttons, for a window with no system frame: five operations on the one window, none with an argument,
   * so there is nothing for a renderer to choose. Only that window's own top frame may call them (window.ts).
   */
  window: { calls: { frame: [], minimize: [], toggleMaximize: [], close: [], isMaximized: [] } },
  /**
   * The right-click menu: one boolean, whether it offers its two fixed entries for asking about the selection. No label,
   * no command and no text crosses; which entry was chosen comes back as an event. Only the window's own top frame may call it.
   */
  menu: { calls: { askable: ["boolean"] } },
} as const satisfies SectionTables;

export type Section = keyof typeof SECTIONS;
/** A section's calls, as the port types them. */
export type Calls<S extends Section> = SectionPorts[S];
/** A section's streams, as they cross (none for most sections). */
export type Streams<S extends Section> = S extends keyof SectionStreams ? SectionStreams[S] : Record<never, never>;

/** One method of a section: its name in the section, its channel, its argument types, and whether it is a stream. */
export interface Method {
  readonly name: string;
  readonly channel: string;
  readonly types: readonly ArgType[];
  readonly streamed: boolean;
}

/** A section's methods, calls first. The one place a channel's name is made. */
export function methodsOf(section: Section): readonly Method[] {
  const spec: { calls: Record<string, readonly ArgType[]>; streams?: Record<string, readonly ArgType[]> } = SECTIONS[section];
  const of = (table: Record<string, readonly ArgType[]>, streamed: boolean) => Object.entries(table).map(([name, types]) => ({ name, channel: `${section}:${name}`, types, streamed }));
  return [...of(spec.calls, false), ...of(spec.streams ?? {}, true)];
}

/** Every method that crosses, by channel name: "record:readText", "device:remove", "port:machine". */
export const CHANNELS: Readonly<Record<string, readonly ArgType[]>> = Object.fromEntries((Object.keys(SECTIONS) as Section[]).flatMap(methodsOf).map((m) => [m.channel, m.types]));

/** The window's close protocol, the one thing that crosses the bridge that is not a call from the renderer: main asks, the renderer answers once it has saved. */
export const CLOSE_ASK = "window:before-close";
export const CLOSE_DONE = "window:close-ready";
/** Main tells the renderer, with a boolean, that the window was maximised or restored. */
export const MAXIMIZED = "window:maximized";
/** Main tells the renderer which of the right-click menu's two entries for the selection was chosen: "ask" or "explain". */
export const ABOUT_SELECTION_CHOSEN = "menu:about-selection";

/** The events main sends the renderer in reply, by channel name, with the arguments each carries: the preload listens through this, so what it expects is the table's. */
export interface ReplyEvents {
  "models:text": [id: string, text: string];
  "models:status": [id: string, status: ModelStatus];
  "window:maximized": [maximized: boolean];
  "menu:about-selection": [what: "ask" | "explain"];
}

const MAX_STRING = 64 * 1024 * 1024;

const isCount = (x: unknown) => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isStat = (x: unknown): boolean => {
  if (typeof x !== "object" || x === null) return false;
  const o = x as Record<string, unknown>;
  return (o["kind"] === "file" || o["kind"] === "dir") && isCount(o["size"]) && isCount(o["modified"]) && typeof o["hash"] === "string" && /^[0-9a-f]{32}$/.test(o["hash"]);
};

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const onlyKeys = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));
const isText = (x: unknown, min: number, max: number): x is string => typeof x === "string" && x.length >= min && x.length <= max;
const isProvider = (x: unknown) => (PROVIDER_IDS as readonly unknown[]).includes(x);
const isTier = (x: unknown) => (TIERS as readonly unknown[]).includes(x);

/**
 * What a file or folder name of an export may be: one level, no separators or characters a file system forbids, not a dot
 * name, in NFC, at most `max` UTF-8 bytes, and not a name Windows reserves (export-names.ts says why).
 */
// eslint-disable-next-line no-control-regex -- control characters are exactly what a file name may not hold
export const isExportName = (x: unknown, max: number): x is string => typeof x === "string" && x.length >= 1 && utf8Length(x) <= max && x === x.normalize("NFC") && !/[\\/:*?"<>|\u0000-\u001f]/.test(x) && !/^\.+$/.test(x) && !/^[. ]|[. ]$/.test(x) && !isReserved(x);
/**
 * What one file of an export may be called: a safe name ending in ".md", flat or in one folder of the export ("Stoicism/space.md",
 * every Space's notes at once); never deeper, never a path out of it. Each part is held to `isExportName`.
 */
export const isExportFile = (x: unknown, max: number): x is string => {
  if (typeof x !== "string" || !x.endsWith(".md")) return false;
  const parts = x.split("/");
  return parts.length <= 2 && parts.every((p) => isExportName(p, max));
};
/**
 * The export's files, checked as one: each name `isExportFile`, no two that are one on a Mac or Windows folder, and no folder
 * that is also a file's name. The caller checks the count and the size.
 */
export const exportFilesProblem = (names: readonly string[], max: number): string | null => {
  const seen = new Set<string>();
  const folders = new Set<string>();
  for (const name of names) {
    if (!isExportFile(name, max)) return "not a Markdown file name";
    if (seen.has(collisionKey(name))) return "a name twice";
    seen.add(collisionKey(name));
    if (name.includes("/")) folders.add(collisionKey(name.split("/")[0]!));
  }
  return [...folders].some((f) => seen.has(f)) ? "a folder with a file's name" : null;
};
export const MAX_EXPORT_FILES = 10_000;
export const MAX_NAME = 200;
export const MAX_EXPORT_BYTES = 64 * 1024 * 1024;
const isExportFiles = (x: unknown): boolean => {
  if (!Array.isArray(x) || x.length > MAX_EXPORT_FILES) return false;
  let total = 0;
  for (const f of x as unknown[]) {
    if (!isObject(f) || !onlyKeys(f, ["name", "text"]) || typeof f["name"] !== "string" || typeof f["text"] !== "string") return false;
    total += f["text"].length;
  }
  // Two names that are one on a Mac or Windows folder are refused here, not found out half-way through.
  return total <= MAX_EXPORT_BYTES && exportFilesProblem((x as { name: string }[]).map((f) => f.name), MAX_NAME) === null;
};

const MAX_KEY = 4096;
const MAX_SYSTEM = 1024 * 1024;
const MAX_CONVERSATION = 8 * 1024 * 1024;
const MAX_MESSAGES = 500;

const isPatch = (x: unknown): boolean =>
  isObject(x) && onlyKeys(x, ["enabled", "baseUrl", "apiKey"]) && (x["enabled"] === undefined || typeof x["enabled"] === "boolean") && (x["baseUrl"] === undefined || isText(x["baseUrl"], 0, 2048)) && (x["apiKey"] === undefined || isText(x["apiKey"], 0, MAX_KEY));
const isChoice = (x: unknown): boolean => x === null || (isObject(x) && onlyKeys(x, ["provider", "model"]) && isProvider(x["provider"]) && isModelId(x["model"]));
const isCompletion = (x: unknown): boolean => {
  if (!isObject(x) || !onlyKeys(x, ["model", "system", "messages", "json", "task", "tier"])) return false;
  if (x["model"] === null || !isChoice(x["model"]) || !isText(x["system"], 0, MAX_SYSTEM) || !isText(x["task"], 1, 100)) return false;
  if (x["json"] !== undefined && typeof x["json"] !== "boolean") return false;
  if (x["tier"] !== undefined && x["tier"] !== "own" && !(TIERS as readonly unknown[]).includes(x["tier"])) return false;
  const messages = x["messages"];
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_MESSAGES) return false;
  let total = 0;
  for (const m of messages as unknown[]) {
    if (!isObject(m) || !onlyKeys(m, ["role", "content"]) || (m["role"] !== "user" && m["role"] !== "assistant") || typeof m["content"] !== "string") return false;
    total += m["content"].length;
  }
  return total <= MAX_CONVERSATION;
};

/** Throws unless `args` is exactly the arguments the channel declares (a "?" one may be left out). */
export function checkArgs(channel: string, args: readonly unknown[]): void {
  const types = CHANNELS[channel];
  if (!types) throw new TypeError(`${channel}: not a method of the port`);
  const required = types.filter((t) => !t.endsWith("?")).length;
  if (args.length < required || args.length > types.length) throw new TypeError(`${channel}: expected ${required === types.length ? types.length : `${required} to ${types.length}`} arguments`);
  types.forEach((type, i) => {
    const v = args[i];
    const bad = (what: string) => new TypeError(`${channel}: argument ${i + 1} must be ${what}`);
    switch (type) {
      case "string":
        if (typeof v !== "string") throw bad("a string");
        if (v.length > MAX_STRING) throw new TypeError(`${channel}: argument ${i + 1} is too long`);
        break;
      case "spaceId":
        if (!isId("s", v)) throw bad("a Space's id");
        break;
      case "expect":
        if (v !== "absent" && !isStat(v)) throw bad('"absent" or a file version');
        break;
      case "folder":
        if (!isExportName(v, MAX_NAME)) throw bad("a folder name: one level, no separators");
        break;
      case "files":
        if (!isExportFiles(v)) throw bad("a list of Markdown files: names ending in .md, flat or in one folder, and their text");
        break;
      case "boolean":
        if (typeof v !== "boolean") throw bad("a boolean");
        break;
      case "boolean?":
        if (v !== undefined && typeof v !== "boolean") throw bad("a boolean");
        break;
      case "provider":
        if (!isProvider(v)) throw bad("a provider");
        break;
      case "providers":
        if (!Array.isArray(v) || v.length > PROVIDER_IDS.length || !v.every(isProvider) || new Set(v).size !== v.length) throw bad("a list of distinct providers");
        break;
      case "provider?":
        if (v !== undefined && !isProvider(v)) throw bad("a provider");
        break;
      case "tier":
        if (!isTier(v)) throw bad("a tier");
        break;
      case "patch":
        if (!isPatch(v)) throw bad("an enabled flag, an address and a key, and nothing else");
        break;
      case "choice":
        if (!isChoice(v)) throw bad("null or a provider and a model's id");
        break;
      case "requestId":
        if (typeof v !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(v)) throw bad("a request id");
        break;
      case "guided":
        if (!isProvider(v) || v === "openai") throw bad("a provider with an install guide");
        break;
      case "completion":
        if (!isCompletion(v)) throw bad("a request: model, system, messages, task");
        break;
    }
  });
}

/**
 * What the notes keep on this device in `notes.json`: panel state, how each Space's page was left, when each note was
 * last open, and dismissed sync conflict copies. Per device, never in the record (a dismissed copy is still a file
 * there, only no longer shown here). It also keeps a Space's unsaved note text until its rescue has saved it in the
 * record; forgetting a Space never removes that text.
 *
 * Hides the files' shape and that reading never fails (a missing, torn or newer file is the defaults, field by field,
 * and keys an older Jukpo wrote are ignored). Writes happen in order, and a failed write is reported once while the
 * change still stands on screen.
 */
import type { DeviceFiles } from "../port";
import { settle, type Reads } from "./reads";
import { DEVICE_FILES, DRAFTS_FOLDER, ORPHANS } from "../device/device-files";
import { removeAll } from "../device/forget-once";
import { DEFAULT_RULES } from "../learning/rules";
import { isObject } from "../record/schema";

const DEFAULT_WINDOW_MS = DEFAULT_RULES.notesMinutes * 60_000;

/** The panel's width in CSS px: where a drag stops, and where it starts and returns to on a double click. */
export const PANEL_WIDTH = { min: 280, initial: 360, max: 640 } as const;
/** Any width as one the panel can have: whole px, within the bounds. */
export const panelWidth = (px: number): number =>
  Number.isFinite(px) ? Math.round(Math.min(PANEL_WIDTH.max, Math.max(PANEL_WIDTH.min, px))) : PANEL_WIDTH.initial;

/**
 * How a Space's page was left: an area's explicit choice (true: unfolded, false: folded; absent: the page's default).
 */
export interface KeptView {
  readonly areas: Readonly<Record<string, boolean>>;
  /** The full graph was open, and the idea chosen in it. */
  readonly graph: boolean;
  readonly idea: string | null;
}

interface DeviceNotes {
  /** Closed by default: the panel starts as a slim rail, and opens when the learner asks. */
  readonly panelOpen: boolean;
  readonly panelWidth: number;
  readonly hintSeen: number;
  /** All notes' first-visit line was dismissed. */
  readonly pageHintDismissed: boolean;
  readonly reads: Reads;
  /** A conflict copy's key and the hash of the text dismissed: a copy that changes comes back. */
  readonly dismissed: Readonly<Record<string, string>>;
  readonly spaces: Readonly<Record<string, KeptView>>;
}

export const DEFAULT_NOTES: DeviceNotes = {
  panelOpen: false,
  panelWidth: PANEL_WIDTH.initial,
  hintSeen: 0,
  pageHintDismissed: false,
  reads: {},
  dismissed: {},
  spaces: {},
};

const FILE = DEVICE_FILES.notes;

/** A kept view that says nothing the page's defaults do not: it is not written. */
export const isDefaultKept = (k: KeptView): boolean => !k.graph && k.idea === null && Object.keys(k.areas).length === 0;

/** Any value as the kept views: what is not well-formed is left out, field by field. */
export function parseKept(raw: unknown): Record<string, KeptView> {
  const out: Record<string, KeptView> = {};
  if (!isObject(raw)) return out;
  for (const [space, v] of Object.entries(raw)) {
    if (!isObject(v)) continue;
    const areas: Record<string, boolean> = {};
    if (isObject(v["areas"]))
      for (const [a, open] of Object.entries(v["areas"])) if (typeof open === "boolean") areas[a] = open;
    const kept: KeptView = {
      areas,
      graph: v["graph"] === true,
      idea: typeof v["idea"] === "string" ? v["idea"] : null,
    };
    if (!isDefaultKept(kept)) out[space] = kept;
  }
  return out;
}

export function parseNotes(text: string | null, now: number, windowMs = DEFAULT_WINDOW_MS): DeviceNotes {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text ?? "null");
  } catch {
    // a file that does not parse is the defaults
  }
  const o = isObject(raw) ? raw : {};
  const reads: Record<string, { at: number; open: boolean }> = {};
  if (isObject(o["reads"]))
    for (const [k, v] of Object.entries(o["reads"]))
      if (isObject(v) && typeof v["at"] === "number" && Number.isFinite(v["at"]))
        reads[k] = { at: v["at"], open: false };
  const dismissed: Record<string, string> = {};
  if (isObject(o["dismissed"]))
    for (const [k, v] of Object.entries(o["dismissed"])) if (typeof v === "string") dismissed[k] = v;
  return {
    panelOpen: typeof o["panelOpen"] === "boolean" ? o["panelOpen"] : DEFAULT_NOTES.panelOpen,
    panelWidth: typeof o["panelWidth"] === "number" ? panelWidth(o["panelWidth"]) : DEFAULT_NOTES.panelWidth,
    hintSeen:
      typeof o["hintSeen"] === "number" && Number.isSafeInteger(o["hintSeen"]) && o["hintSeen"] >= 0
        ? o["hintSeen"]
        : 0,
    pageHintDismissed: o["pageHintDismissed"] === true,
    // A card open when the app ended is read until its last heartbeat, not still open.
    reads: settle(reads, now, windowMs),
    dismissed,
    spaces: parseKept(o["spaces"]),
  };
}

const serializeNotes = (n: DeviceNotes): string => {
  const file = {
    format: 1,
    panelOpen: n.panelOpen,
    panelWidth: n.panelWidth,
    hintSeen: n.hintSeen,
    pageHintDismissed: n.pageHintDismissed,
    reads: n.reads,
    dismissed: n.dismissed,
    spaces: n.spaces,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
};

/** Unsaved text kept in the device folder: per note, the words and the hash of the note they were written against. */
export type Stash = Readonly<Record<string, { readonly text: string; readonly base: string }>>;

const stashPath = (space: string) => `${DRAFTS_FOLDER}/notes-${space}.json`;

function parseStash(text: string | null): Stash {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text ?? "null");
  } catch {
    // a file that does not parse is no stash
  }
  const out: Record<string, { text: string; base: string }> = {};
  const drafts = isObject(raw) && isObject(raw["drafts"]) ? raw["drafts"] : {};
  for (const [key, v] of Object.entries(drafts))
    if (isObject(v) && typeof v["text"] === "string" && typeof v["base"] === "string")
      out[key] = { text: v["text"], base: v["base"] };
  return out;
}

export interface NotesDevice {
  /** A Space's unsaved text kept for the next start; empty if none. */
  readStash(space: string): Promise<Stash>;
  /** Replaces it (an empty one removes the file), after the writes before it. */
  writeStash(space: string, stash: Stash): void;
  /** Reads the file; call once before anything else. */
  load(): Promise<void>;
  get(): DeviceNotes;
  /** Changes it and writes it (after the writes before it). */
  update(change: (current: DeviceNotes) => DeviceNotes): void;
  /** Resolves when everything changed so far is written. */
  flush(): Promise<void>;
  /**
   * Forgets what is kept for Spaces erased from the record, in the write queue. Their unsaved text is the rescue's.
   * Rejects if a file could not go, saying nothing itself: when to ask again is the caller's (device/forget-once.ts).
   */
  forgetSpaces(gone: ReadonlySet<string>): Promise<void>;
}

/** `windowMs` is the rules' reading window, so a start forgets no more and no less than the rule keeps. */
export function createNotesDevice(
  device: DeviceFiles,
  now: () => number,
  onError: (error: unknown) => void,
  windowMs: () => number = () => DEFAULT_WINDOW_MS,
): NotesDevice {
  let state = DEFAULT_NOTES;
  let writes: Promise<void> = Promise.resolve();
  const update = (change: (current: DeviceNotes) => DeviceNotes): void => {
    state = change(state);
    const text = serializeNotes(state);
    writes = writes.then(() => device.writeText(FILE, text)).catch(onError);
  };
  const forgetKept = (gone: ReadonlySet<string>): void => {
    if (gone.size === 0) return;
    // A read's key is its kind and an id ("space:<id>"); a dismissed copy's key starts with its Space.
    const keyOf = (k: string) => k.slice(k.indexOf(":") + 1);
    const ofGone = (k: string) => [...gone].some((s) => k.startsWith(s));
    if (
      !Object.keys(state.spaces).some((s) => gone.has(s)) &&
      !Object.keys(state.reads).some((k) => gone.has(keyOf(k))) &&
      !Object.keys(state.dismissed).some(ofGone)
    )
      return;
    update((n) => ({
      ...n,
      spaces: Object.fromEntries(Object.entries(n.spaces).filter(([s]) => !gone.has(s))),
      reads: Object.fromEntries(Object.entries(n.reads).filter(([k]) => !gone.has(keyOf(k)))),
      dismissed: Object.fromEntries(Object.entries(n.dismissed).filter(([k]) => !ofGone(k))),
    }));
  };
  return {
    async load() {
      state = parseNotes(await device.readText(FILE).catch(() => null), now(), windowMs());
    },
    get: () => state,
    update,
    flush: () => writes,
    forgetSpaces(gone) {
      const files = writes.then(() => removeAll([...gone].map((s) => device.remove(ORPHANS.notes(s)))));
      // The queue goes on whatever happened; only the caller hears of a failure.
      writes = files.catch(() => undefined);
      forgetKept(gone);
      return files;
    },
    async readStash(space) {
      return parseStash(await device.readText(stashPath(space)).catch(() => null));
    },
    writeStash(space, stash) {
      const empty = Object.keys(stash).length === 0;
      const text = `${JSON.stringify({ format: 1, drafts: stash })}\n`;
      writes = writes
        .then(() => (empty ? device.remove(stashPath(space)) : device.writeText(stashPath(space), text)))
        .catch(onError);
    },
  };
}

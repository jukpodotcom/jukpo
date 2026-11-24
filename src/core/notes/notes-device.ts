/**
 * What the notes keep on this device, in the device folder's `notes.json`:
 * whether the panel is open and how wide it is, how each Space's page was left (space-view.ts reads and changes it; its shape is this file's), when each note's card was last open (the
 * 30-minute rule's data, reads.ts), how many times the practice line has been
 * seen, and which sync conflict copies were dismissed. Per device, never in the
 * record: a panel's state is how one learner arranges one screen, and a
 * dismissed copy is still a file in the record (the record's port cannot remove
 * one), only no longer shown here.
 *
 * It also keeps a Space's unsaved note text: for the next start
 * (`drafts/notes-<space>.json`), and, for a Space that went, where the learner
 * can find it (`orphans/notes-<space>.json`).
 *
 * Hides: the files' names and shape, and that reading never fails (a file that is missing,
 * torn or from a newer Jukpo is the defaults, field by field; a width out of
 * bounds is the nearest bound), writing in order
 * one at a time, and that a failed write is reported once and the change still
 * stands on screen.
 */
import type { DeviceFiles } from "../port";
import { settle, type Reads } from "./reads";
import { DEVICE_FILES } from "../device/device-files";
import { forgetOnce } from "../device/forget-once";

/** The panel's width in CSS px: where a drag stops, and where it starts and goes back to (a double click on its edge). */
export const PANEL_WIDTH = { min: 280, initial: 360, max: 640 } as const;
/** Any width as one the panel can have: whole px, within the bounds. */
export const panelWidth = (px: number): number => (Number.isFinite(px) ? Math.round(Math.min(PANEL_WIDTH.max, Math.max(PANEL_WIDTH.min, px))) : PANEL_WIDTH.initial);

/** How a Space's page was left, the part kept on the device (space-view.ts uses it): an area's explicit choice (true: unfolded, false: folded; absent: the page's default) and the switch. */
export interface KeptView {
  readonly areas: Readonly<Record<string, boolean>>;
  readonly revisitsOnly: boolean;
  /** The full graph was open, and the idea chosen in it. */
  readonly graph: boolean;
  readonly idea: string | null;
}

export interface DeviceNotes {
  /** Closed by default: the panel starts as a slim rail, and opens when the learner asks. */
  readonly panelOpen: boolean;
  readonly panelWidth: number;
  readonly hintSeen: number;
  readonly reads: Reads;
  /** A conflict copy's key (Space, note, file name) and the hash of the text that was dismissed: a copy that changes comes back. */
  readonly dismissed: Readonly<Record<string, string>>;
  /** How each Space's page was left (folded areas, "Revisits only"); see space-view.ts. */
  readonly spaces: Readonly<Record<string, KeptView>>;
}

export const DEFAULT_NOTES: DeviceNotes = { panelOpen: false, panelWidth: PANEL_WIDTH.initial, hintSeen: 0, reads: {}, dismissed: {}, spaces: {} };

const FILE = DEVICE_FILES.notes;
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** A kept view that says nothing the page's defaults do not: it is not written. */
export const isDefaultKept = (k: KeptView): boolean => !k.revisitsOnly && !k.graph && k.idea === null && Object.keys(k.areas).length === 0;

/** Any value as the device's record of kept views: what is not well-formed is left out, field by field. */
export function parseKept(raw: unknown): Record<string, KeptView> {
  const out: Record<string, KeptView> = {};
  if (!isObject(raw)) return out;
  for (const [space, v] of Object.entries(raw)) {
    if (!isObject(v)) continue;
    const areas: Record<string, boolean> = {};
    if (isObject(v["areas"])) for (const [a, open] of Object.entries(v["areas"])) if (typeof open === "boolean") areas[a] = open;
    const kept: KeptView = { areas, revisitsOnly: v["revisitsOnly"] === true, graph: v["graph"] === true, idea: typeof v["idea"] === "string" ? v["idea"] : null };
    if (!isDefaultKept(kept)) out[space] = kept;
  }
  return out;
}

export function parseNotes(text: string | null, now: number, windowMs?: number): DeviceNotes {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text ?? "null");
  } catch {
    // a file that does not parse is the defaults
  }
  const o = isObject(raw) ? raw : {};
  const reads: Record<string, { at: number; open: boolean }> = {};
  if (isObject(o["reads"])) for (const [k, v] of Object.entries(o["reads"])) if (isObject(v) && typeof v["at"] === "number" && Number.isFinite(v["at"])) reads[k] = { at: v["at"], open: false };
  const dismissed: Record<string, string> = {};
  if (isObject(o["dismissed"])) for (const [k, v] of Object.entries(o["dismissed"])) if (typeof v === "string") dismissed[k] = v;
  return {
    panelOpen: typeof o["panelOpen"] === "boolean" ? o["panelOpen"] : DEFAULT_NOTES.panelOpen,
    panelWidth: typeof o["panelWidth"] === "number" ? panelWidth(o["panelWidth"]) : DEFAULT_NOTES.panelWidth,
    hintSeen: typeof o["hintSeen"] === "number" && Number.isSafeInteger(o["hintSeen"]) && o["hintSeen"] >= 0 ? o["hintSeen"] : 0,
    // A card open when the app ended is read until its last heartbeat, not still open.
    reads: settle(reads, now, windowMs),
    dismissed,
    spaces: parseKept(o["spaces"]),
  };
}

export const serializeNotes = (n: DeviceNotes): string => `${JSON.stringify({ format: 1, panelOpen: n.panelOpen, panelWidth: n.panelWidth, hintSeen: n.hintSeen, reads: n.reads, dismissed: n.dismissed, spaces: n.spaces }, null, 2)}\n`;

/** Unsaved text kept in the device folder: per note, the words and the hash of the note they were written against. */
export type Stash = Readonly<Record<string, { readonly text: string; readonly base: string }>>;

const stashPath = (space: string) => `drafts/notes-${space}.json`;
const orphanPath = (space: string) => `orphans/notes-${space}.json`;

export function parseStash(text: string | null): Stash {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text ?? "null");
  } catch {
    // a file that does not parse is no stash
  }
  const out: Record<string, { text: string; base: string }> = {};
  const drafts = isObject(raw) && isObject(raw["drafts"]) ? raw["drafts"] : {};
  for (const [key, v] of Object.entries(drafts)) if (isObject(v) && typeof v["text"] === "string" && typeof v["base"] === "string") out[key] = { text: v["text"], base: v["base"] };
  return out;
}

export interface NotesDevice {
  /** A Space's unsaved text kept for the next start; empty if none. */
  readStash(space: string): Promise<Stash>;
  /** Replaces it (an empty one removes the file), after the writes before it. */
  writeStash(space: string, stash: Stash): void;
  /** Keeps unsaved text of a Space that is gone (a sync deleted it) where the learner can find it: the device folder's `orphans`. */
  writeOrphan(space: string, drafts: Stash): void;
  /** Reads the file; call once before anything else. */
  load(): Promise<void>;
  get(): DeviceNotes;
  /** Changes it and writes it (after the writes before it). */
  update(change: (current: DeviceNotes) => DeviceNotes): void;
  /** Resolves when everything changed so far is written. */
  flush(): Promise<void>;
  /**
   * Forgets what is kept for Spaces erased from the record: how their page was left, their notebook's reads and their dismissed copies
   * (written only if there was any), and their unsaved text, kept and orphaned (removed once per Space while this lives, see
   * forget-once.ts: an orphan kept after that, for a Space whose notebook still had text, stays until the next start). Resolves when
   * those files are gone, or their removal failed (said once, and tried again at the next call); they go before anything asked
   * for after it is written.
   */
  forgetSpaces(gone: ReadonlySet<string>): Promise<void>;
}

/** `windowMs` is the 30-minute rule's window from the rules, so a start forgets no more and no less than the rule keeps. */
export function createNotesDevice(device: DeviceFiles, now: () => number, onError: (error: unknown) => void, windowMs?: () => number): NotesDevice {
  let state = DEFAULT_NOTES;
  let writes: Promise<void> = Promise.resolve();
  const update = (change: (current: DeviceNotes) => DeviceNotes): void => {
    state = change(state);
    const text = serializeNotes(state);
    writes = writes.then(() => device.writeText(FILE, text)).catch(onError);
  };
  /** How their pages were left, their notebooks' reads and their dismissed copies, for Spaces erased: written only if there was any. */
  const forgetKept = (gone: ReadonlySet<string>): void => {
    if (gone.size === 0) return;
    // A read's key is its kind and an id ("space:<id>", "idea:<id>", …): only a Space's own reads name it. A dismissed copy's key starts with its Space.
    const keyOf = (k: string) => k.slice(k.indexOf(":") + 1);
    const ofGone = (k: string) => [...gone].some((s) => k.startsWith(s));
    if (!Object.keys(state.spaces).some((s) => gone.has(s)) && !Object.keys(state.reads).some((k) => gone.has(keyOf(k))) && !Object.keys(state.dismissed).some(ofGone)) return;
    update((n) => ({
      ...n,
      spaces: Object.fromEntries(Object.entries(n.spaces).filter(([s]) => !gone.has(s))),
      reads: Object.fromEntries(Object.entries(n.reads).filter(([k]) => !gone.has(keyOf(k)))),
      dismissed: Object.fromEntries(Object.entries(n.dismissed).filter(([k]) => !ofGone(k))),
    }));
  };
  /** Erased Spaces' unsaved text, kept and orphaned, in the write queue: both files are tried, whichever fails. */
  const forgetFiles = forgetOnce((spaces) => {
    const run = writes.then(async () => {
      const tried = await Promise.allSettled([...spaces].flatMap((s) => [device.remove(stashPath(s)), device.remove(orphanPath(s))]));
      const failed = tried.find((t) => t.status === "rejected");
      if (failed) throw failed.reason;
    });
    writes = run.catch(onError);
    return run;
  });
  return {
    async load() {
      state = parseNotes(await device.readText(FILE).catch(() => null), now(), windowMs?.());
    },
    get: () => state,
    update,
    flush: () => writes,
    forgetSpaces(gone) {
      const files = forgetFiles(gone);
      forgetKept(gone);
      // A failure was said by the write queue.
      return files.catch(() => undefined);
    },
    writeOrphan(space, drafts) {
      const text = `${JSON.stringify({ format: 1, drafts })}\n`;
      writes = writes.then(() => device.writeText(orphanPath(space), text)).catch(onError);
    },
    async readStash(space) {
      return parseStash(await device.readText(stashPath(space)).catch(() => null));
    },
    writeStash(space, stash) {
      const empty = Object.keys(stash).length === 0;
      const text = `${JSON.stringify({ format: 1, drafts: stash })}\n`;
      writes = writes.then(() => (empty ? device.remove(stashPath(space)) : device.writeText(stashPath(space), text))).catch(onError);
    },
  };
}

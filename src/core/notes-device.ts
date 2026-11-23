/**
 * What the notes keep on this device, in the device folder's `notes.json`:
 * whether the panel is open, when each note's card was last open (the
 * 30-minute rule's data, reads.ts), how many times the practice line has been
 * seen, and which sync conflict copies were dismissed. Per device, never in the
 * record: a panel's state is how one learner arranges one screen, and a
 * dismissed copy is still a file in the record (the record's port cannot remove
 * one), only no longer shown here.
 *
 * Hides: the file's shape and that reading never fails (a file that is missing,
 * torn or from a newer Jukpo is the defaults, field by field), writing in order
 * one at a time, and that a failed write is reported once and the change still
 * stands on screen.
 */
import type { DeviceFiles } from "./port";
import { settle, type Reads } from "./reads";

export interface DeviceNotes {
  readonly panelOpen: boolean;
  readonly hintSeen: number;
  readonly reads: Reads;
  /** A conflict copy's key (Space, note, file name) and the hash of the text that was dismissed: a copy that changes comes back. */
  readonly dismissed: Readonly<Record<string, string>>;
}

export const DEFAULT_NOTES: DeviceNotes = { panelOpen: true, hintSeen: 0, reads: {}, dismissed: {} };

const FILE = "notes.json";
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export function parseNotes(text: string | null, now: number): DeviceNotes {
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
    hintSeen: typeof o["hintSeen"] === "number" && Number.isSafeInteger(o["hintSeen"]) && o["hintSeen"] >= 0 ? o["hintSeen"] : 0,
    // A card open when the app ended is read until its last heartbeat, not still open.
    reads: settle(reads, now),
    dismissed,
  };
}

export const serializeNotes = (n: DeviceNotes): string => `${JSON.stringify({ format: 1, panelOpen: n.panelOpen, hintSeen: n.hintSeen, reads: n.reads, dismissed: n.dismissed }, null, 2)}\n`;

export interface NotesDevice {
  /** Reads the file; call once before anything else. */
  load(): Promise<void>;
  get(): DeviceNotes;
  /** Changes it and writes it (after the writes before it). */
  update(change: (current: DeviceNotes) => DeviceNotes): void;
  /** Resolves when everything changed so far is written. */
  flush(): Promise<void>;
}

export function createNotesDevice(device: DeviceFiles, now: () => number, onError: (error: unknown) => void): NotesDevice {
  let state = DEFAULT_NOTES;
  let writes: Promise<void> = Promise.resolve();
  return {
    async load() {
      state = parseNotes(await device.readText(FILE).catch(() => null), now());
    },
    get: () => state,
    update(change) {
      state = change(state);
      const text = serializeNotes(state);
      writes = writes.then(() => device.writeText(FILE, text)).catch(onError);
    },
    flush: () => writes,
  };
}

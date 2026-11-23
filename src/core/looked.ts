/**
 * What was read when: a log, on this device only, of each idea's material that
 * has been on screen, so that an answer given soon after is practice ("Practice
 * · you read your notes 12 minutes ago").
 *
 * Hides: that it is a file (`looked.json` in the device folder, never synced),
 * its shape, that it is read once and kept in memory, that writes are queued
 * one after another, and that entries older than the window are dropped when
 * the file is written, so it never grows. A card counts while it is on screen;
 * an idea's note card and the Space's notebook (L9) are further sources of the
 * same kind.
 *
 * What a caller may rely on: nothing throws. `show` and `hide` are cheap and
 * need not be awaited; `since` says how long ago material of the idea was last
 * on screen, or null if it was not within the minutes the caller names. Material
 * still on screen was looked at just now. A file that is missing, damaged or
 * from another version reads as nothing looked at.
 */
import type { IdeaId } from "./ids";
import type { DeviceFiles } from "./port";

export type Source = "card" | "note" | "notebook";

interface Entry {
  readonly idea: IdeaId;
  readonly source: Source;
  readonly from: number;
  /** When it left the screen; null while it is on it. */
  to: number | null;
}

const FILE = "looked.json";
const SOURCES: readonly Source[] = ["card", "note", "notebook"];
const MINUTE = 60_000;

export interface Looked {
  /** The material is on screen now. Showing it again while it is shown changes nothing. */
  show(idea: IdeaId, source: Source): Promise<void>;
  /** It has left the screen. */
  hide(idea: IdeaId, source?: Source): Promise<void>;
  /** Minutes since material of the idea was last on screen (0 while it is), or null if that was more than `within` minutes ago. */
  since(idea: IdeaId, within: number): Promise<number | null>;
}

export function createLooked(device: Pick<DeviceFiles, "readText" | "writeText">, now: () => number, notesMinutes: () => number): Looked {
  let entries: Entry[] | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const load = async (): Promise<Entry[]> => {
    if (entries) return entries;
    const found: Entry[] = [];
    try {
      const raw: unknown = JSON.parse((await device.readText(FILE)) ?? "null");
      const list = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)["entries"] : null;
      for (const e of Array.isArray(list) ? list : []) {
        const o = e as Record<string, unknown>;
        if (typeof o["idea"] === "string" && SOURCES.includes(o["source"] as Source) && typeof o["from"] === "number" && (o["to"] === null || typeof o["to"] === "number")) {
          found.push({ idea: o["idea"] as IdeaId, source: o["source"] as Source, from: o["from"], to: o["to"] as number | null });
        }
      }
    } catch {
      // Nothing looked at.
    }
    entries ??= found;
    return entries;
  };

  // The log is cut to the window when it is written; what is still on screen is never cut.
  const save = (): Promise<void> => {
    const run = async () => {
      const all = await load();
      const cutoff = now() - notesMinutes() * MINUTE;
      entries = all.filter((e) => e.to === null || e.to >= cutoff);
      try {
        await device.writeText(FILE, JSON.stringify({ entries }));
      } catch {
        // The log is a convenience: a failed write loses a practice tag, not the record.
      }
    };
    queue = queue.then(run, run);
    return queue as Promise<void>;
  };

  return {
    async show(idea, source) {
      const all = await load();
      if (all.some((e) => e.idea === idea && e.source === source && e.to === null)) return;
      all.push({ idea, source, from: now(), to: null });
      await save();
    },
    async hide(idea, source) {
      const all = await load();
      let changed = false;
      for (const e of all) if (e.idea === idea && e.to === null && (!source || e.source === source)) {
          e.to = now();
          changed = true;
        }
      if (changed) await save();
    },
    async since(idea, within) {
      const all = await load();
      let last: number | null = null;
      for (const e of all) if (e.idea === idea) last = Math.max(last ?? -Infinity, e.to ?? now());
      if (last === null) return null;
      const minutes = Math.floor((now() - last) / MINUTE);
      return minutes <= within ? minutes : null;
    },
  };
}

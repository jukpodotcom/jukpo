/**
 * When this device may erase a Space from Recently deleted by itself, and from
 * when it counts the days: this device's own count, kept in the device folder
 * (`trash.json`, never synced), so that no other device's clock and no stale
 * view of the record can erase a Space early.
 *
 * Hides the file and the rule. What a caller may rely on:
 * - **The count starts here.** A Space's days run from the later of its trash
 *   event's place in the order (`h[0]`) and the first time this device saw it in
 *   the trash, and start again if it leaves the trash. A device whose clock is
 *   behind, or that only now learns of a Space deleted long ago, cannot shorten
 *   anyone's 30 days; each device gives the learner its own 30 days of seeing it.
 * - **Automatic erasure only on a view kept current.** It is allowed only in a
 *   session whose start found this device had read the record recently (within
 *   `trashStaleDays`, and not in its own future), with no such gap or backward
 *   jump of the clock since, and only once the session has been reading for
 *   `trashQuietMinutes`, so the first read after a start never erases: sync has
 *   time to bring a restore made elsewhere. Anything else waits for a later
 *   session. Delete forever, which the learner asks for, is not affected.
 * - Never throws: a missing or damaged file is no history, which allows nothing.
 */
import type { DeviceFiles } from "./port";
import type { SpaceId } from "./ids";
import type { Rules } from "./learning/rules";
import { DEVICE_FILES } from "./device-files";

const FILE = DEVICE_FILES.trash;
const DAY = 86_400_000;

export interface TrashClock {
  /** Reads the file; call once before anything else. */
  load(): Promise<void>;
  /**
   * A read of the record at `now`, with every Space in the trash and its trash event's `h[0]`: notes what this device sees
   * and returns, for each, when its days count from.
   */
  observe(now: number, trashed: readonly { id: SpaceId; since: number }[]): Map<SpaceId, number>;
  /** Whether a Space past its days may be erased without the learner asking, now. */
  mayPurge(now: number): boolean;
  /** Resolves when what was noted is written. */
  flush(): Promise<void>;
}

interface Kept {
  seen: Record<string, number>;
  lastRead: number | null;
}

function parse(text: string | null): Kept {
  try {
    const raw: unknown = JSON.parse(text ?? "null");
    const o = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const seen: Record<string, number> = {};
    const s = o["seen"];
    if (typeof s === "object" && s !== null) for (const [k, v] of Object.entries(s)) if (typeof v === "number" && Number.isFinite(v)) seen[k] = v;
    return { seen, lastRead: typeof o["lastRead"] === "number" && Number.isFinite(o["lastRead"]) ? o["lastRead"] : null };
  } catch {
    return { seen: {}, lastRead: null };
  }
}

export function createTrashClock(device: Pick<DeviceFiles, "readText" | "writeText">, rules: () => Rules): TrashClock {
  let kept: Kept = { seen: {}, lastRead: null };
  /** When this session began reading, or null before its first read. */
  let began: number | null = null;
  /** The session's view may be stale (a stale start, a gap or a clock that went back): it never erases by itself. */
  let stale = false;
  let writes: Promise<void> = Promise.resolve();

  const gapTooLong = (from: number | null, now: number) => from === null || now < from || now - from > rules().trashStaleDays * DAY;

  return {
    async load() {
      kept = parse(await device.readText(FILE).catch(() => null));
    },
    observe(now, trashed) {
      if (gapTooLong(kept.lastRead, now)) stale = true;
      began ??= now;
      const seen: Record<string, number> = {};
      for (const t of trashed) seen[t.id] = kept.seen[t.id] ?? now;
      kept = { seen, lastRead: now };
      const text = `${JSON.stringify({ format: 1, ...kept })}\n`;
      writes = writes.then(() => device.writeText(FILE, text)).catch(() => undefined);
      return new Map(trashed.map((t) => [t.id, Math.max(t.since, seen[t.id]!)]));
    },
    mayPurge(now) {
      return !stale && began !== null && now - began >= rules().trashQuietMinutes * 60_000;
    },
    flush: () => writes,
  };
}

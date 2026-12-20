// Decides when a Page's local edits become a saved Version: 2 minutes after the last edit, 10 minutes after the first
// unsaved one however busy the editing, or as the Page closes or the App quits. Hides its timers and clock.

/** Quiet time after a Page's last local edit before it is saved as a Version. */
export const versionIdleMs = 2 * 60 * 1000;
/** Longest a Page's first unsaved local edit waits for a Version while editing goes on. */
export const versionLongestMs = 10 * 60 * 1000;

/** The timers and clock the scheduler runs on; tests pass fake ones. */
export type SchedulerClock = {
  now(): number;
  setTimeout(run: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
};

const systemClock: SchedulerClock = {
  now: () => Date.now(),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

/** One Account's view of one Page. */
export type PageRef = { accountId: string; spaceId: string; noteId: string };

export type VersionScheduler = {
  /** Notes a local edit to the Page, so a Version follows on schedule. */
  edited(page: PageRef): void;
  /** Clears any scheduled save for the Page, returning whether one was armed. */
  disarm(page: PageRef): boolean;
  /** Saves the Page now if it has edits no Version holds yet, as it closes. */
  flushNote(page: PageRef): Promise<void>;
  /** Saves every Page with edits no Version holds yet and waits for saves under way, as the App quits. */
  flushAll(): Promise<void>;
};

type Waiting = { page: PageRef; firstEdit: number; timer: ReturnType<typeof setTimeout> | undefined };

/** Runs `save` for each due Page; transient failures leave the Page armed for retry on close or quit. */
export function createVersionScheduler(
  save: (page: PageRef) => Promise<void>,
  clock: SchedulerClock = systemClock,
): VersionScheduler {
  const waiting = new Map<string, Waiting>();
  const running = new Set<Promise<void>>();
  const runningByKey = new Map<string, Promise<void>>();

  const run = (key: string, rearmOnFailure: boolean): Promise<void> => {
    const entry = waiting.get(key);
    if (entry === undefined) return Promise.resolve();
    if (entry.timer !== undefined) clock.clearTimeout(entry.timer);
    waiting.delete(key);
    const saving = Promise.resolve()
      .then(() => save(entry.page))
      .catch(() => {
        if (rearmOnFailure && !waiting.has(key)) {
          waiting.set(key, { page: entry.page, firstEdit: entry.firstEdit, timer: undefined });
        }
      })
      .finally(() => {
        running.delete(saving);
        if (runningByKey.get(key) === saving) runningByKey.delete(key);
      });
    running.add(saving);
    runningByKey.set(key, saving);
    return saving;
  };

  return {
    edited(page) {
      const key = keyOf(page);
      const now = clock.now();
      const entry = waiting.get(key);
      if (entry?.timer !== undefined) clock.clearTimeout(entry.timer);
      const firstEdit = entry?.firstEdit ?? now;
      const delay = Math.max(0, Math.min(versionIdleMs, firstEdit + versionLongestMs - now));
      waiting.set(key, { page, firstEdit, timer: clock.setTimeout(() => void run(key, true), delay) });
    },

    disarm(page) {
      const key = keyOf(page);
      const entry = waiting.get(key);
      if (entry === undefined) return false;
      if (entry.timer !== undefined) clock.clearTimeout(entry.timer);
      waiting.delete(key);
      return true;
    },

    async flushNote(page) {
      const key = keyOf(page);
      const inFlight = runningByKey.get(key);
      if (inFlight !== undefined) await inFlight;
      await run(key, false);
    },

    async flushAll() {
      await Promise.all([...waiting.keys()].map((key) => run(key, false)));
      await Promise.all(running);
      if (waiting.size > 0) {
        await Promise.all([...waiting.keys()].map((key) => run(key, false)));
      }
    },
  };
}

function keyOf({ accountId, spaceId, noteId }: PageRef): string {
  return JSON.stringify([accountId, spaceId, noteId]);
}

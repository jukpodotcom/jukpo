/**
 * The names the core keeps in the device folder, in one place: its files, and
 * the paths of what it sets aside in its folders. The desktop adapter lets the
 * renderer reach exactly these (and nothing else there: not Chromium's files,
 * the adapter's secrets, or settings.json), so a new device file is added here
 * or the adapter refuses it.
 */
import type { DeviceId, SpaceId } from "../ids";

export const DEVICE_FILES = {
  device: "device.json",
  sidebar: "sidebar.json",
  appearance: "appearance.json",
  notes: "notes.json",
  rules: "rules.json",
  sittings: "sittings.json",
  offers: "offers.json",
  tasks: "tasks.json",
  /** The day's lesson rewrites and failed checks, so a restart does not lift their caps. */
  lessons: "lessons.json",
  /** One line per model call (task, tier, sizes, times; never content), for judging waits on numbers. */
  calls: "model-calls.log",
} as const;

/**
 * The folder unsent answers and unsaved note text are kept in: grading/draft.ts and notes/notes-device.ts write there.
 */
export const DRAFTS_FOLDER = "drafts";

/** Folders the core writes into: unsent answers, cached data, kept-aside notes, unreadable lines. */
const DEVICE_FOLDERS = [DRAFTS_FOLDER, "cache", "orphans", "damaged"] as const;

/** Every top-level name in the device folder the renderer may reach. */
export const DEVICE_VISIBLE: readonly string[] = [...Object.values(DEVICE_FILES), ...DEVICE_FOLDERS];

/** What this device keeps aside, in `orphans/`, for a Space it no longer shows. */
export const ORPHANS = {
  /** Everything kept aside for `space`: removed with it. */
  of: (space: string) => `orphans/${space}`,
  /** The lines `dev` wrote in `month` to a deleted Space after its delete. */
  lines: (space: SpaceId, dev: DeviceId, month: string) => `orphans/${space}/${dev}-${month}.jsonl`,
  /** A Space's unsaved notes, as older versions kept them once it went (only removed now). */
  notes: (space: string) => `orphans/notes-${space}.json`,
} as const;

/** Copies of files that were not what they should be, in `damaged/`, for a person to look at. */
export const DAMAGED = {
  /** An erasure marker whose bytes are not a marker's. */
  marker: (space: SpaceId) => `damaged/erased-${space}.json`,
  /** A `device.json` that did not parse, found at `at` (ms). */
  device: (at: number) => `damaged/device-${at}.json`,
  /** Generated content whose bytes do not match `hash`, its name. */
  content: (hash: string) => `damaged/${hash}.md`,
} as const;

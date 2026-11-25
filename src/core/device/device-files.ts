/**
 * The names the core keeps in the device folder, in one place. The desktop
 * adapter lets the renderer reach exactly these (and nothing else there: not
 * Chromium's files, the adapter's secrets, or settings.json), so a new device
 * file is added here or the adapter refuses it.
 */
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
  where: "where.json",
  /** One line per model call (task, tier, sizes, times; never content), for judging waits on numbers. */
  calls: "model-calls.log",
} as const;

/** Folders the core writes into: unsent answers, cached data, kept-aside notes, unreadable lines. */
export const DEVICE_FOLDERS = ["drafts", "cache", "orphans", "damaged"] as const;

/** Every top-level name in the device folder the renderer may reach. */
export const DEVICE_VISIBLE: readonly string[] = [...Object.values(DEVICE_FILES), ...DEVICE_FOLDERS];

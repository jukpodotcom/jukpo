/**
 * Which Spaces' big pictures this device has shown in a sitting, so each is shown once per device and Space. It hides
 * the device file and its format; what was seen is a courtesy, so a file that cannot be read or written is never an
 * error, only a big picture shown once more.
 */
import type { SpaceId } from "../ids";
import type { DeviceFiles } from "../port";
import { isObject } from "../record/schema";
import { DEVICE_FILES } from "../device/device-files";

const FILE = DEVICE_FILES.sittings;

export interface OverviewsSeen {
  has(space: SpaceId): Promise<boolean>;
  /** The big picture of `space` has been shown. */
  mark(space: SpaceId): Promise<void>;
}

export function createOverviewsSeen(device: DeviceFiles): OverviewsSeen {
  let seen: Set<string> | null = null;
  const load = async (): Promise<Set<string>> => {
    if (seen) return seen;
    try {
      // An unreadable file is nothing seen yet: the overview is shown once more.
      const raw: unknown = JSON.parse((await device.readText(FILE).catch(() => null)) ?? "{}");
      const overview = isObject(raw) && Array.isArray(raw.overview) ? raw.overview : [];
      seen = new Set(overview.filter((x): x is string => typeof x === "string"));
    } catch {
      seen = new Set();
    }
    return seen;
  };
  return {
    has: async (space) => (await load()).has(space),
    async mark(space) {
      const set = await load();
      set.add(space);
      // If it cannot be written, one is shown again.
      await device.writeText(FILE, JSON.stringify({ overview: [...set] })).catch(() => undefined);
    },
  };
}

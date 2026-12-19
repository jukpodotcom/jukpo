// Mobile renderer bridge: runs the shared client engine in-process with Capacitor storage.
import type { Bridge } from "../bridge";
import { createMobileBridge } from "../mobile/bridge";
import { followPageBackground } from "../mobile/status-bar";

export const platform = "mobile" as const;

// Once per app start, independent of whether the Bridge starts, so a retried start never adds a second watcher.
followPageBackground();

let cached: Promise<Bridge> | undefined;

export function getBridge(): Promise<Bridge> {
  if (cached === undefined) {
    const pending = createMobileBridge().catch((error: unknown) => {
      if (cached === pending) cached = undefined;
      throw error;
    });
    cached = pending;
  }
  return cached;
}

// Mobile renderer bridge: runs the shared client engine in-process with Capacitor storage.
import type { Bridge } from "../bridge";
import { createMobileBridge } from "../mobile/bridge";

export const platform = "mobile" as const;

let cached: Promise<Bridge> | undefined;

export function getBridge(): Promise<Bridge> {
  cached ??= createMobileBridge();
  return cached;
}

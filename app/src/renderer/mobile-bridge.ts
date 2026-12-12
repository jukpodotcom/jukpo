// Mobile renderer bridge: runs the shared client engine in-process with Capacitor storage.
import type { Bridge } from "../bridge";
import { createMobileBridge } from "../mobile/bridge";

let cached: Bridge | undefined;

export function getBridge(): Promise<Bridge> {
  cached ??= createMobileBridge();
  return Promise.resolve(cached);
}

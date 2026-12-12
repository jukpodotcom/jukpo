// Resolves the platform Bridge: Electron preload on Desktop, in-process Capacitor adapter on Mobile.
import type { Bridge } from "../bridge";

let cached: Promise<Bridge> | undefined;

export function getBridge(): Promise<Bridge> {
  if (window.jukpo !== undefined) return Promise.resolve(window.jukpo);
  cached ??= import("../mobile/bridge").then(({ createMobileBridge }) => createMobileBridge());
  return cached;
}

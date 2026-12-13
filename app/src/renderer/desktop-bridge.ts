// Desktop renderer bridge: requires Electron preload window.jukpo and fails loudly if absent.
import type { Bridge } from "../bridge";

export const platform = "desktop" as const;

export function getBridge(): Promise<Bridge> {
  if (window.jukpo === undefined) {
    return Promise.reject(new Error("Desktop bridge is unavailable."));
  }
  return Promise.resolve(window.jukpo);
}

/**
 * The buttons of a window with no system frame (Linux, when the learner chose
 * "Jukpo's own"): which frame the window is made with, and the four operations
 * the app's own top bar may ask of it. Responsible for those and nothing else;
 * window.ts decides who may call them (the app's own top frame) and bridge.ts what
 * they take (nothing).
 *
 * Hides: that the frame is chosen once, from the device's appearance file, before
 * the window exists (a change applies at the next start), and that `close` is the
 * window's ordinary close, so the save-before-close path (closing.ts) is the one
 * thing that ends a window, whoever asked.
 */
import { parseAppearance, windowFrame } from "../../core/device/appearance";
import type { Platform } from "../../core/port";

/** The operating system as the core names it. */
export const platformOf = (nodePlatform: string): Platform =>
  nodePlatform === "darwin" ? "macos" : nodePlatform === "win32" ? "windows" : "linux";

/** The frame to make the window with, from the device's appearance file's text (null if there is none). */
export const frameFor = (nodePlatform: string, appearanceText: string | null): "system" | "own" =>
  windowFrame(platformOf(nodePlatform), parseAppearance(appearanceText).windowButtons);

/** What a window must be able to do for the buttons; Electron's BrowserWindow does. */
export interface ControlledWindow {
  minimize(): void;
  maximize(): void;
  unmaximize(): void;
  isMaximized(): boolean;
  close(): void;
}

export function createWindowControls(win: ControlledWindow, frame: "system" | "own") {
  return {
    frame: async () => frame,
    minimize: async () => win.minimize(),
    toggleMaximize: async () => (win.isMaximized() ? win.unmaximize() : win.maximize()),
    close: async () => win.close(),
    isMaximized: async () => win.isMaximized(),
  };
}

/**
 * The app/ folder is the wiring every screen shares: the one core (this
 * module), React's subscription to the workspace (workspace.tsx), a screen's
 * reads of the core (useRead), the system's reduced motion (systemMotion) and
 * the window's wording (words.ts, the one place for it). A screen gets the core
 * and the workspace from here and nowhere else.
 *
 * The window's one core: built once from the port the preload supplies. The UI
 * knows the core, never the platform (`window.jukpo` is only read here).
 */
import { useEffect, useState } from "react";
import { createCore, createWorkspace, type Platform } from "../../core";

export const core = createCore(window.jukpo);
export const workspace = createWorkspace(window.jukpo, core.models);
/** The window's own fixed operations (clipboard, links, folder picker). */
export const shell = window.jukpo.shell;

/** The window's buttons and frame (used only when the window has no system frame). */
export const windowPort = window.jukpo.window;

/** The right-click menu's say in asking about the selection (one boolean, and which entry was chosen). */
export const menuPort = window.jukpo.menu;

/** Whose buttons the window has, once it is known: the system's until then, so a window with a frame never shows a second set. */
export function useWindowFrame(): "system" | "own" {
  const [frame, set] = useState<"system" | "own">("system");
  useEffect(() => {
    let current = true;
    void windowPort.frame().then((f) => current && set(f));
    return () => {
      current = false;
    };
  }, []);
  return frame;
}

/** Updating the app itself (three fixed operations). */
export const updates = window.jukpo.updates;

/** The operating system, asked once. */
const system = shell.about().then((a) => a.platform);

/** The operating system, once it is known (Linux until then: the window is drawn before the answer). */
export function usePlatform(): Platform {
  const [platform, set] = useState<Platform>("linux");
  useEffect(() => {
    let current = true;
    void system.then((p) => current && set(p));
    return () => {
      current = false;
    };
  }, []);
  return platform;
}

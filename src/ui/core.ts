/**
 * The window's one core: built once from the port the preload supplies. The UI
 * knows the core, never the platform (`window.jukpo` is only read here).
 */
import { useEffect, useState } from "react";
import { createCore, createWorkspace, type Platform } from "../core";

export const core = createCore(window.jukpo);
export const workspace = createWorkspace(window.jukpo, core.models);
/** The window's own fixed operations (clipboard, links, folder picker). */
export const shell = window.jukpo.shell;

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

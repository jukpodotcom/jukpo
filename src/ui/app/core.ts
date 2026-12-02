/**
 * The app/ folder is the wiring every screen shares: the one core (this
 * module), React's subscription to the workspace and the core's stores
 * (workspace.tsx), an async read as state (useAsync.ts) and a screen's reads of
 * the record (useRead.ts), this device's model work settings
 * (useWorkSettings.ts), the window's clock (now.ts), the system's reduced motion
 * (systemMotion.ts) and the window's wording (words.ts, the one place for it).
 * A screen gets the core and the workspace from here and nowhere else.
 *
 * The window's one core: built once from the port the preload supplies. The UI
 * knows the core, never the platform (`window.jukpo` is only read here).
 */
import { createCore, createWorkspace, type Platform, type Port } from "../../core";
import { useAsync } from "./useAsync";

export const core = createCore(window.jukpo);
export const workspace = createWorkspace(window.jukpo, core.models);
/** The window's own fixed operations (clipboard, links, folder picker). */
export const shell = window.jukpo.shell;

/** The window's buttons and frame (used only when the window has no system frame). */
export const windowPort = window.jukpo.window;

/** The right-click menu's say in asking about the selection (one boolean, and which entry was chosen). */
export const menuPort = window.jukpo.menu;

/**
 * The model settings the main process keeps (providers and signing in, a tier's model, showing the model's thinking):
 * fixed operations, read and changed as they are. A reply is the core's (`core.models`), never asked here, and the
 * core's own reads of the tiers go through it too.
 */
export const modelSettings: Pick<
  Port["models"],
  "providers" | "setProvider" | "signIn" | "setTier" | "showThinking" | "setShowThinking"
> = window.jukpo.models;

/**
 * Whose buttons the window has, once it is known: the system's until then, so a window with a frame never shows a
 * second set.
 */
export function useWindowFrame(): "system" | "own" {
  return useAsync(() => windowPort.frame(), [])[0] ?? "system";
}

/** Updating the app itself (three fixed operations). */
export const updates = window.jukpo.updates;

/** The operating system, asked once. */
const system = shell.about().then((a) => a.platform);

/** The operating system, once it is known (Linux until then: the window is drawn before the answer). */
export function usePlatform(): Platform {
  return useAsync(() => system, [])[0] ?? "linux";
}

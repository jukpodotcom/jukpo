/**
 * The window's one core: built once from the port the preload supplies. The UI
 * knows the core, never the platform (`window.jukpo` is only read here).
 */
import { createCore, createWorkspace } from "../core";

export const core = createCore(window.jukpo);
export const workspace = createWorkspace(window.jukpo);
/** The window's own fixed operations (clipboard, links, folder picker). */
export const shell = window.jukpo.shell;

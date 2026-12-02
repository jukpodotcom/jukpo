/**
 * The window's memory, for window.ts: where the window was, so the next start opens it the same. Responsible for when
 * the state is written (moves and resizes settle, then one write; the closing one at once) and whether this platform
 * can place a window at all. What the file says and how it is read is the core's (`reopen.ts`).
 *
 * Hides: that the file is in the device folder but not among the names the renderer may reach, that the size kept is
 * the window's normal one (not a maximised or full-screen one), and that a failed write is dropped. Pure of Electron:
 * everything it does to the window is a `WatchedWindow` call.
 */
import {
  parseWindow,
  serializeWindow,
  windowToStart,
  type Rect,
  type WindowStart,
  type WindowState,
} from "../../core/workspace/reopen";

export const WINDOW_FILE = "window.json";

/** How long after the last move or resize the state is written: dragging is not a write per pixel. */
export const SETTLE_MS = 400;

/**
 * Whether an app may choose where its window goes. Wayland does not let it, and Electron uses Wayland when the session
 * is one.
 */
export function canPlaceWindows(
  platform: string,
  env: Readonly<Record<string, string | undefined>>,
  ozone: string,
): boolean {
  if (platform !== "linux") return true;
  const wayland = env["XDG_SESSION_TYPE"] === "wayland" || Boolean(env["WAYLAND_DISPLAY"]);
  return !wayland || ozone === "x11";
}

/** The window to make, from the file's text and the screens there are (work areas, the primary first). */
export const startFrom = (text: string | null, screens: readonly Rect[], canPlace: boolean): WindowStart =>
  windowToStart(parseWindow(text), screens, canPlace);

/** What the window must offer to be watched; Electron's BrowserWindow does. */
export interface WatchedWindow {
  getBounds(): Rect;
  isMaximized(): boolean;
  isFullScreen(): boolean;
  isMinimized(): boolean;
  isDestroyed(): boolean;
}

export interface Watch {
  /** The window moved, resized, or changed state. */
  changed(): void;
  /** The window is closing: written now (once, however many close events a close takes). */
  closing(): void;
}

export function watchWindow(
  win: WatchedWindow,
  host: { write(text: string): void; later(run: () => void, ms: number): void },
  start: Rect | null,
): Watch {
  // The window as it is when neither maximised nor full screen: what a state change must not overwrite.
  let normal: Rect | null = start;
  let pending = 0;
  let closed = false;
  const save = () => {
    if (win.isDestroyed()) return;
    const bounds = win.getBounds();
    if (!win.isMaximized() && !win.isFullScreen() && !win.isMinimized())
      normal = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
    if (!normal) return;
    const state: WindowState = { ...normal, maximized: win.isMaximized(), fullscreen: win.isFullScreen() };
    host.write(serializeWindow(state));
  };
  return {
    changed() {
      // Kept as it happens, written when it settles.
      if (!win.isDestroyed() && !win.isMaximized() && !win.isFullScreen() && !win.isMinimized())
        normal = win.getBounds();
      const mine = ++pending;
      host.later(() => {
        if (mine === pending) save();
      }, SETTLE_MS);
    },
    closing() {
      if (closed) return;
      closed = true;
      pending++;
      save();
    },
  };
}

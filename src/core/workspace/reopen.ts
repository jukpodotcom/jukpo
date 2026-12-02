/**
 * Where the window reopens, as pure functions over `window.json` (size, place and maximised or full-screen state; per
 * device, never synced). The page is not reopened: a restart starts on Home. Hides that a missing, torn or newer file
 * is "nothing remembered", that a window is only put where a screen can show it (else the system places it, and a size
 * is kept within the screen and above a floor), and that a platform that cannot place windows (Wayland) keeps size
 * and state but not position.
 */
import { isObject } from "../record/schema";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The window as it was left: its size and place when not maximised or full screen, and which of those it was in. */
export interface WindowState extends Rect {
  readonly maximized: boolean;
  readonly fullscreen: boolean;
}

/** What a new window is made with. `at` is null when the system places it. */
export interface WindowStart {
  readonly width: number;
  readonly height: number;
  readonly at: { readonly x: number; readonly y: number } | null;
  readonly maximized: boolean;
  readonly fullscreen: boolean;
}

const WINDOW_DEFAULT = { width: 960, height: 640 } as const;
/** The smallest window a stored size can bring back, so a damaged file cannot make an unusable one. */
const WINDOW_MIN = { width: 480, height: 360 } as const;
/** How much of a stored window must be on a screen to keep its place: enough to find and drag it. */
const WINDOW_VISIBLE = { width: 120, height: 60 } as const;

const whole = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const json = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
};

/** The window file's text as a state, or null if it holds no usable size. */
export function parseWindow(text: string | null): WindowState | null {
  const o = json(text);
  if (!isObject(o) || !whole(o["width"]) || !whole(o["height"]) || !whole(o["x"]) || !whole(o["y"])) return null;
  return {
    x: Math.round(o["x"]),
    y: Math.round(o["y"]),
    width: Math.round(o["width"]),
    height: Math.round(o["height"]),
    maximized: o["maximized"] === true,
    fullscreen: o["fullscreen"] === true,
  };
}

export const serializeWindow = (w: WindowState): string => `${JSON.stringify({ format: 1, ...w }, null, 2)}\n`;

const overlap = (a: Rect, b: Rect): { width: number; height: number } => ({
  width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
});

/**
 * The window to open. `screens` are the work areas there are now, the primary first; `canPlace` is false where an app
 * cannot choose its window's place (Wayland).
 */
export function windowToStart(saved: WindowState | null, screens: readonly Rect[], canPlace: boolean): WindowStart {
  const primary = screens[0];
  if (!saved) return { ...WINDOW_DEFAULT, at: null, maximized: false, fullscreen: false };
  const fit = (size: number, floor: number, room: number | undefined) => Math.max(floor, Math.min(size, room ?? size));
  const onScreen = canPlace
    ? screens.find(
        (s) =>
          overlap(saved, s).width >= WINDOW_VISIBLE.width &&
          overlap(saved, s).height >= WINDOW_VISIBLE.height &&
          saved.y >= s.y - 1,
      )
    : undefined;
  const room = onScreen ?? primary;
  const width = fit(saved.width, WINDOW_MIN.width, room?.width);
  const height = fit(saved.height, WINDOW_MIN.height, room?.height);
  let at: WindowStart["at"] = null;
  if (canPlace && onScreen) at = { x: saved.x, y: saved.y };
  // A place that cannot be shown is centred on the primary screen.
  else if (canPlace && primary)
    at = {
      x: Math.round(primary.x + (primary.width - width) / 2),
      y: Math.round(primary.y + (primary.height - height) / 2),
    };
  return { width, height, at, maximized: saved.maximized, fullscreen: saved.fullscreen };
}

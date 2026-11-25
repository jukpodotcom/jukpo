/**
 * Where the window reopens: how Jukpo finds its window again at launch, as pure functions over
 * `window.json` (the window's size, place and maximised or full-screen state; per device, never
 * synced). The page is not reopened: a restart is a fresh session and starts on Home (places.ts
 * keeps where the learner was in each Space, for the session only).
 *
 * Hides: that the file reads as "nothing remembered" when missing, torn or from a newer Jukpo,
 * field by field; that a window is only put where a screen can show it (a place that is off every
 * screen, or on a screen that is gone, is the system's own placing, and a size is brought within
 * the screen and above a floor); and that a platform that does not let an app place its windows
 * (Wayland) keeps size and state but not position.
 *
 * What a caller may rely on: nothing here reads or writes the record.
 */

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The window as it was left: the size and place it has when not maximised or full screen, and which of those it was in. */
export interface WindowState extends Rect {
  readonly maximized: boolean;
  readonly fullscreen: boolean;
}

/** What a new window is made with. `at` is null when the system places it (centred where it can be, else wherever the compositor chooses). */
export interface WindowStart {
  readonly width: number;
  readonly height: number;
  readonly at: { readonly x: number; readonly y: number } | null;
  readonly maximized: boolean;
  readonly fullscreen: boolean;
}

export const WINDOW_DEFAULT = { width: 960, height: 640 } as const;
/** The smallest window a stored size can bring back: a damaged file cannot make a window that cannot be used. */
export const WINDOW_MIN = { width: 480, height: 360 } as const;
/** How much of a stored window must be on a screen for its place to be kept: enough to find and drag it. */
export const WINDOW_VISIBLE = { width: 120, height: 60 } as const;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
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
 * The window to open. `screens` are the work areas of the screens there are now, the primary first;
 * `canPlace` is whether the platform lets an app choose where its window goes (Wayland does not).
 */
export function windowToStart(saved: WindowState | null, screens: readonly Rect[], canPlace: boolean): WindowStart {
  const primary = screens[0];
  if (!saved) return { ...WINDOW_DEFAULT, at: null, maximized: false, fullscreen: false };
  // Never larger than the screen it will be on, never smaller than the floor.
  const fit = (size: number, floor: number, room: number | undefined) => Math.max(floor, Math.min(size, room ?? size));
  const onScreen = canPlace ? screens.find((s) => overlap(saved, s).width >= WINDOW_VISIBLE.width && overlap(saved, s).height >= WINDOW_VISIBLE.height && saved.y >= s.y - 1) : undefined;
  const room = onScreen ?? primary;
  const width = fit(saved.width, WINDOW_MIN.width, room?.width);
  const height = fit(saved.height, WINDOW_MIN.height, room?.height);
  let at: WindowStart["at"] = null;
  if (canPlace && onScreen) at = { x: saved.x, y: saved.y };
  // A place that cannot be shown: centred on the primary screen.
  else if (canPlace && primary) at = { x: Math.round(primary.x + (primary.width - width) / 2), y: Math.round(primary.y + (primary.height - height) / 2) };
  return { width, height, at, maximized: saved.maximized, fullscreen: saved.fullscreen };
}

/**
 * Appearance: theme, text size, content width, reduced motion, and whether
 * the activity pill shows and its leaves fall. Pure.
 *
 * Responsible for the choices, their words (the settings page's labels), and
 * what is stored: the device folder's `appearance.json`, per device because a
 * phone and a desktop want different sizes. Hides that a stored value that is
 * not one of the choices (or a file that does not parse) is the default, so
 * reading never fails and an older or newer file cannot break the window.
 */
import { isObject } from "../record/schema";

export const THEMES = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
] as const;
export const TEXT_SIZES = [
  { id: "small", label: "Small" },
  { id: "default", label: "Default" },
  { id: "large", label: "Large" },
] as const;
export const WIDTHS = [
  { id: "narrow", label: "Narrow" },
  { id: "default", label: "Default" },
  { id: "wide", label: "Wide" },
] as const;

export const WINDOW_BUTTONS = [
  { id: "system", label: "System" },
  { id: "own", label: "Jukpo’s own" },
] as const;

type Theme = (typeof THEMES)[number]["id"];
type TextSize = (typeof TEXT_SIZES)[number]["id"];
type Width = (typeof WIDTHS)[number]["id"];
type WindowButtons = (typeof WINDOW_BUTTONS)[number]["id"];

export interface Appearance {
  readonly theme: Theme;
  readonly textSize: TextSize;
  readonly width: Width;
  /**
   * No transitions or animation anywhere. Null until the learner chooses: then the operating system's own setting
   * decides (`resolveMotion`).
   */
  readonly reduceMotion: boolean | null;
  /**
   * Who draws the window's minimise, maximise and close buttons. Only Linux has the choice (see `windowFrame`);
   * the window's frame is made once, at start, so a change applies after a restart.
   */
  readonly windowButtons: WindowButtons;
  /**
   * Whether the panel that streams a model's thinking is left open when there is thinking to show (it is closed until
   * the learner opens it).
   */
  readonly thinkingOpen: boolean;
  /** Whether the activity pill (what the model is doing, shown only while it works) appears; on unless turned off. */
  readonly activityPill: boolean;
  /**
   * Whether a few quiet leaves drift down in the activity pill while nothing runs; on unless turned off. Reduced motion
   * overrides it.
   */
  readonly leaves: boolean;
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: "system",
  textSize: "default",
  width: "default",
  reduceMotion: null,
  windowButtons: "system",
  thinkingOpen: false,
  activityPill: true,
  leaves: true,
};

const pick = <T extends string>(choices: readonly { id: T }[], value: unknown, fallback: T): T =>
  choices.find((c) => c.id === value)?.id ?? fallback;

export function parseAppearance(text: string | null): Appearance {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text ?? "null");
  } catch {
    // a file that does not parse is the defaults
  }
  const o = isObject(raw) ? raw : {};
  return {
    theme: pick(THEMES, o["theme"], DEFAULT_APPEARANCE.theme),
    textSize: pick(TEXT_SIZES, o["textSize"], DEFAULT_APPEARANCE.textSize),
    width: pick(WIDTHS, o["width"], DEFAULT_APPEARANCE.width),
    reduceMotion: typeof o["reduceMotion"] === "boolean" ? o["reduceMotion"] : null,
    windowButtons: pick(WINDOW_BUTTONS, o["windowButtons"], DEFAULT_APPEARANCE.windowButtons),
    thinkingOpen: typeof o["thinkingOpen"] === "boolean" ? o["thinkingOpen"] : DEFAULT_APPEARANCE.thinkingOpen,
    activityPill: typeof o["activityPill"] === "boolean" ? o["activityPill"] : DEFAULT_APPEARANCE.activityPill,
    leaves: typeof o["leaves"] === "boolean" ? o["leaves"] : DEFAULT_APPEARANCE.leaves,
  };
}

export const serializeAppearance = (a: Appearance): string => `${JSON.stringify({ format: 1, ...a }, null, 2)}\n`;

/** Whether motion is reduced: the learner's choice if they made one, else what the operating system asks for. */
export const resolveMotion = (reduceMotion: boolean | null, systemReduces: boolean): boolean =>
  reduceMotion ?? systemReduces;

/** The theme as drawn: "system" follows the operating system's, which only the window knows. */
export const resolveTheme = (theme: Theme, systemIsDark: boolean): "light" | "dark" =>
  theme === "system" ? (systemIsDark ? "dark" : "light") : theme;

/**
 * The frame the window is made with: "own" (no system frame; the app draws a top bar with its buttons) only on Linux
 * and only when chosen. macOS and Windows always have their native frame, whatever a file says.
 */
export const windowFrame = (platform: "macos" | "windows" | "linux", buttons: WindowButtons): "system" | "own" =>
  platform === "linux" && buttons === "own" ? "own" : "system";

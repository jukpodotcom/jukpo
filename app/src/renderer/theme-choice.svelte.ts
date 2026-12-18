// The colour theme this device shows: the theme families there are, the chosen family and light/dark scheme kept in
// localStorage, and marking the document root with them so theme.css recolours the app. A choice shows at once and
// survives restarts.
import { createSubscriber } from "svelte/reactivity";

/** Every family has a light and a dark version, so any of them can follow the system. */
export const THEMES = [
  { id: "flynt", name: "Flynt", light: "Light", dark: "Dark" },
  { id: "tokyo-night", name: "Tokyo Night", light: "Day", dark: "Night" },
  { id: "catppuccin", name: "Catppuccin", light: "Latte", dark: "Mocha" },
  { id: "dracula", name: "Dracula", light: "Alucard", dark: "Dracula" },
  { id: "nord", name: "Nord", light: "Snow Storm", dark: "Polar Night" },
  { id: "one", name: "One", light: "Light", dark: "Dark" },
  { id: "gruvbox", name: "Gruvbox", light: "Light", dark: "Dark" },
  { id: "rose-pine", name: "Rosé Pine", light: "Dawn", dark: "Main" },
  { id: "solarized", name: "Solarized", light: "Light", dark: "Dark" },
  { id: "github", name: "GitHub", light: "Light", dark: "Dark" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

/** `system` follows the device's own light or dark setting. */
export type ThemeScheme = "system" | "light" | "dark";

export type ThemeSetting = { readonly theme: ThemeId; readonly scheme: ThemeScheme };

export const THEME_STORAGE_KEY = "jukpo.theme.v1";

export type ThemeStorage = Pick<Storage, "getItem" | "setItem">;

/** The element theme.css reads the theme from. */
export type ThemedRoot = { readonly dataset: DOMStringMap };

export type ThemeChoiceStore = {
  readonly current: ThemeSetting;
  choose(next: ThemeSetting): void;
};

const DEFAULT_SETTING: ThemeSetting = { theme: "flynt", scheme: "system" };

const isThemeId = (value: unknown): value is ThemeId => THEMES.some((theme) => theme.id === value);
const isThemeScheme = (value: unknown): value is ThemeScheme =>
  value === "system" || value === "light" || value === "dark";

function defaultStorage(): ThemeStorage | undefined {
  try {
    return typeof window !== "undefined" ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

function readSaved(storage: ThemeStorage | undefined): ThemeSetting {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(THEME_STORAGE_KEY) ?? "null");
    if (typeof saved !== "object" || saved === null) return DEFAULT_SETTING;
    const theme = "theme" in saved && isThemeId(saved.theme) ? saved.theme : DEFAULT_SETTING.theme;
    const scheme = "scheme" in saved && isThemeScheme(saved.scheme) ? saved.scheme : DEFAULT_SETTING.scheme;
    return { theme, scheme };
  } catch {
    // Storage may be unavailable in restricted contexts, or hold something that is not JSON.
    return DEFAULT_SETTING;
  }
}

function show(root: ThemedRoot | undefined, setting: ThemeSetting): void {
  if (root === undefined) return;
  root.dataset.theme = setting.theme;
  if (setting.scheme === "system") delete root.dataset.scheme;
  else root.dataset.scheme = setting.scheme;
}

export function createThemeChoice(storage: ThemeStorage | undefined, root: ThemedRoot | undefined): ThemeChoiceStore {
  let value = readSaved(storage);
  show(root, value);
  let notify: (() => void) | undefined;
  const subscribe = createSubscriber((update) => {
    notify = update;
    return () => {
      notify = undefined;
    };
  });

  return {
    get current() {
      subscribe();
      return value;
    },
    choose(next) {
      value = next;
      show(root, next);
      notify?.();
      try {
        storage?.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota or restriction errors; the theme still shows until the app restarts.
      }
    },
  };
}

/** This device's theme, already showing once this module has loaded. */
export const themeChoice = createThemeChoice(
  defaultStorage(),
  typeof document !== "undefined" ? document.documentElement : undefined,
);

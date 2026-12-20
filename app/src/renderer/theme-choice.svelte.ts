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

/** Accent override; `default` uses the chosen theme family's own accent. */
export const ACCENTS = [
  { id: "default", name: "Theme default", swatch: undefined },
  { id: "amber", name: "Amber", swatch: "#c69f2a" },
  { id: "clay", name: "Clay", swatch: "#ba6836" },
  { id: "rose", name: "Rose", swatch: "#c03054" },
  { id: "plum", name: "Plum", swatch: "#b43c7c" },
  { id: "iris", name: "Iris", swatch: "#603cb4" },
  { id: "delft", name: "Delft", swatch: "#427bae" },
  { id: "teal", name: "Teal", swatch: "#48a8a0" },
  { id: "fern", name: "Fern", swatch: "#60a848" },
  { id: "moss", name: "Moss", swatch: "#93ae42" },
] as const;

export type AccentId = (typeof ACCENTS)[number]["id"];

export const PAGE_WIDTHS = [
  { id: "normal", name: "Normal", hint: "Normal · 680px" },
  { id: "wide", name: "Wide", hint: "Wide · 960px" },
  { id: "full", name: "Full", hint: "Full · 100%" },
] as const;

export type PageWidth = (typeof PAGE_WIDTHS)[number]["id"];

export const EDITOR_SIZES = [
  { id: "small", name: "Small", hint: "Small · 12px" },
  { id: "default", name: "Default", hint: "Default · 14px" },
  { id: "large", name: "Large", hint: "Large · 17px" },
] as const;

export type EditorSize = (typeof EDITOR_SIZES)[number]["id"];

export type ThemeSetting = {
  readonly theme: ThemeId;
  readonly scheme: ThemeScheme;
  readonly accent: AccentId;
  readonly pageWidth: PageWidth;
  readonly editorSize: EditorSize;
};

export const THEME_STORAGE_KEY = "jukpo.theme.v1";

export type ThemeStorage = Pick<Storage, "getItem" | "setItem">;

/** The element theme.css reads the theme from. */
export type ThemedRoot = { readonly dataset: DOMStringMap };

export type ThemeChoiceStore = {
  readonly current: ThemeSetting;
  choose(next: Partial<ThemeSetting>): void;
  reset(): void;
};

const DEFAULT_SETTING: ThemeSetting = {
  theme: "flynt",
  scheme: "system",
  accent: "default",
  pageWidth: "normal",
  editorSize: "default",
};

const isThemeId = (value: unknown): value is ThemeId => THEMES.some((theme) => theme.id === value);
const isThemeScheme = (value: unknown): value is ThemeScheme =>
  value === "system" || value === "light" || value === "dark";
const isAccentId = (value: unknown): value is AccentId => ACCENTS.some((accent) => accent.id === value);
const isPageWidth = (value: unknown): value is PageWidth => PAGE_WIDTHS.some((width) => width.id === value);
const isEditorSize = (value: unknown): value is EditorSize => EDITOR_SIZES.some((size) => size.id === value);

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
    const accent = "accent" in saved && isAccentId(saved.accent) ? saved.accent : DEFAULT_SETTING.accent;
    const pageWidth =
      "pageWidth" in saved && isPageWidth(saved.pageWidth) ? saved.pageWidth : DEFAULT_SETTING.pageWidth;
    const editorSize =
      "editorSize" in saved && isEditorSize(saved.editorSize) ? saved.editorSize : DEFAULT_SETTING.editorSize;
    return { theme, scheme, accent, pageWidth, editorSize };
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
  if (setting.accent === "default") delete root.dataset.accent;
  else root.dataset.accent = setting.accent;
  if (setting.pageWidth === "normal") delete root.dataset.pageWidth;
  else root.dataset.pageWidth = setting.pageWidth;
  if (setting.editorSize === "default") delete root.dataset.editorSize;
  else root.dataset.editorSize = setting.editorSize;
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
    choose(patch) {
      const next: ThemeSetting = { ...value, ...patch };
      value = next;
      show(root, next);
      notify?.();
      try {
        storage?.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota or restriction errors; the theme still shows until the app restarts.
      }
    },
    reset() {
      value = { ...DEFAULT_SETTING };
      show(root, value);
      notify?.();
      try {
        storage?.setItem(THEME_STORAGE_KEY, JSON.stringify(value));
      } catch {
        // Ignore storage quota or restriction errors.
      }
    },
  };
}

/** This device's theme, already showing once this module has loaded. */
export const themeChoice = createThemeChoice(
  defaultStorage(),
  typeof document !== "undefined" ? document.documentElement : undefined,
);

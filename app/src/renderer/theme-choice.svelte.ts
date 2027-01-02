// The colour theme this device shows: the theme families there are, the chosen family and light/dark scheme kept in
// localStorage, and marking the document root with them so theme.css recolours the app. A choice shows at once and
// survives restarts.
import { createSubscriber } from "svelte/reactivity";

/** Every family has a light and a dark version, so any of them can follow the system. */
export const THEMES = [
  { id: "flynt", name: "Flynt", light: "Light", dark: "Dark" },
  { id: "ayu", name: "Ayu", light: "Light", dark: "Dark" },
  { id: "catppuccin", name: "Catppuccin", light: "Latte", dark: "Mocha" },
  { id: "dracula", name: "Dracula", light: "Alucard", dark: "Dracula" },
  { id: "everforest", name: "Everforest", light: "Light", dark: "Dark" },
  { id: "flexoki", name: "Flexoki", light: "Light", dark: "Dark" },
  { id: "github", name: "GitHub", light: "Light", dark: "Dark" },
  { id: "gruvbox", name: "Gruvbox", light: "Light", dark: "Dark" },
  { id: "kanagawa", name: "Kanagawa", light: "Lotus", dark: "Wave" },
  { id: "modus", name: "Modus", light: "Operandi", dark: "Vivendi" },
  { id: "monokai", name: "Monokai", light: "Light", dark: "Dark" },
  { id: "nord", name: "Nord", light: "Snow Storm", dark: "Polar Night" },
  { id: "one", name: "One", light: "Light", dark: "Dark" },
  { id: "rose-pine", name: "Rosé Pine", light: "Dawn", dark: "Main" },
  { id: "solarized", name: "Solarized", light: "Light", dark: "Dark" },
  { id: "tokyo-night", name: "Tokyo Night", light: "Day", dark: "Night" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

/** `system` follows the device's own light or dark setting. */
export type ThemeScheme = "system" | "light" | "dark";

/** Accent override; `default` uses the chosen theme family's own accent, or a `#RRGGBB` hex color. */
export type AccentValue = "default" | `#${string}`;

const SHORT_HEX = /^#([0-9a-f]{3})$/i;
const FULL_HEX = /^#([0-9a-f]{6})$/i;

export function normalizeAccent(value: unknown): AccentValue {
  if (typeof value !== "string") return "default";
  const trimmed = value.trim();
  if (trimmed === "default") return "default";
  const full = FULL_HEX.exec(trimmed)?.[1];
  if (full !== undefined) return `#${full.toUpperCase()}`;
  const short = SHORT_HEX.exec(trimmed)?.[1];
  if (short !== undefined) {
    const [r, g, b] = short.toUpperCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return "default";
}

function contrastTextFor(hex: `#${string}`): string {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  return luminance > 0.36 ? "#100e0c" : "#faf6e9";
}

export const PAGE_WIDTHS = [
  { id: "normal", name: "Normal", hint: "Normal · 680px" },
  { id: "wide", name: "Wide", hint: "Wide · 960px" },
  { id: "full", name: "Full", hint: "Full · 100%" },
] as const;

export type PageWidth = (typeof PAGE_WIDTHS)[number]["id"];

export const TEXT_SIZES = [
  { id: "small", name: "Small", hint: "Small · 12px" },
  { id: "default", name: "Default", hint: "Default · 14px" },
  { id: "large", name: "Large", hint: "Large · 17px" },
] as const;

export type TextSize = (typeof TEXT_SIZES)[number]["id"];

export type ThemeSetting = {
  readonly theme: ThemeId;
  readonly scheme: ThemeScheme;
  readonly accent: AccentValue;
  readonly pageWidth: PageWidth;
  readonly interfaceSize: TextSize;
  readonly editorSize: TextSize;
  readonly showEditorBar: boolean;
  readonly restoreLayoutOnStartup: boolean;
};

export const THEME_STORAGE_KEY = "jukpo.theme.v1";

export type ThemeStorage = Pick<Storage, "getItem" | "setItem">;

/** The element theme.css reads the theme from. */
export type ThemedRoot = {
  readonly dataset: DOMStringMap;
  readonly style?: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty">;
};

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
  interfaceSize: "default",
  editorSize: "default",
  showEditorBar: true,
  restoreLayoutOnStartup: false,
};

const isThemeId = (value: unknown): value is ThemeId => THEMES.some((theme) => theme.id === value);
const isThemeScheme = (value: unknown): value is ThemeScheme =>
  value === "system" || value === "light" || value === "dark";
const isPageWidth = (value: unknown): value is PageWidth => PAGE_WIDTHS.some((width) => width.id === value);
const isTextSize = (value: unknown): value is TextSize => TEXT_SIZES.some((size) => size.id === value);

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
    const accent = "accent" in saved ? normalizeAccent(saved.accent) : DEFAULT_SETTING.accent;
    const pageWidth =
      "pageWidth" in saved && isPageWidth(saved.pageWidth) ? saved.pageWidth : DEFAULT_SETTING.pageWidth;
    const interfaceSize =
      "interfaceSize" in saved && isTextSize(saved.interfaceSize) ? saved.interfaceSize : DEFAULT_SETTING.interfaceSize;
    const editorSize =
      "editorSize" in saved && isTextSize(saved.editorSize) ? saved.editorSize : DEFAULT_SETTING.editorSize;
    const showEditorBar =
      "showEditorBar" in saved && typeof saved.showEditorBar === "boolean"
        ? saved.showEditorBar
        : DEFAULT_SETTING.showEditorBar;
    const restoreLayoutOnStartup =
      "restoreLayoutOnStartup" in saved && typeof saved.restoreLayoutOnStartup === "boolean"
        ? saved.restoreLayoutOnStartup
        : DEFAULT_SETTING.restoreLayoutOnStartup;
    return { theme, scheme, accent, pageWidth, interfaceSize, editorSize, showEditorBar, restoreLayoutOnStartup };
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
  if (setting.accent === "default") {
    delete root.dataset.accent;
    root.style?.removeProperty("--custom-accent");
    root.style?.removeProperty("--custom-on-accent");
  } else {
    root.dataset.accent = setting.accent;
    root.style?.setProperty("--custom-accent", setting.accent);
    root.style?.setProperty("--custom-on-accent", contrastTextFor(setting.accent));
  }
  if (setting.pageWidth === "normal") delete root.dataset.pageWidth;
  else root.dataset.pageWidth = setting.pageWidth;
  if (setting.interfaceSize === "default") delete root.dataset.interfaceSize;
  else root.dataset.interfaceSize = setting.interfaceSize;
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

  function apply(next: ThemeSetting): void {
    value = next;
    show(root, next);
    notify?.();
    try {
      storage?.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota or restriction errors; the theme still shows until the app restarts.
    }
  }

  return {
    get current() {
      subscribe();
      return value;
    },
    choose(patch) {
      const accent = patch.accent !== undefined ? normalizeAccent(patch.accent) : value.accent;
      apply({ ...value, ...patch, accent });
    },
    reset() {
      apply({ ...DEFAULT_SETTING });
    },
  };
}

/** This device's theme, already showing once this module has loaded. */
export const themeChoice = createThemeChoice(
  defaultStorage(),
  typeof document !== "undefined" ? document.documentElement : undefined,
);

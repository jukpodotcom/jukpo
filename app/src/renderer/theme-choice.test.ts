import { describe, expect, it } from "vitest";
import {
  createThemeChoice,
  normalizeAccent,
  THEME_STORAGE_KEY,
  THEMES,
  type ThemedRoot,
  type ThemeStorage,
} from "./theme-choice.svelte";

function makeRoot(): { root: ThemedRoot; props: Record<string, string> } {
  const props: Record<string, string> = {};
  const root: ThemedRoot = {
    dataset: {},
    style: {
      setProperty: (name, value) => {
        if (value !== null) props[name] = value;
      },
      removeProperty: (name) => {
        const prev = props[name] ?? "";
        delete props[name];
        return prev;
      },
    },
  };
  return { root, props };
}

function memoryStorage(initial: Record<string, string> = {}): ThemeStorage {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

describe("createThemeChoice", () => {
  it("offers theme families with distinct ids, Flynt first and the rest alphabetical", () => {
    const ids = THEMES.map((theme) => theme.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe("flynt");
    const rest = THEMES.slice(1).map((theme) => theme.name);
    expect(rest).toEqual([...rest].sort((a, b) => a.localeCompare(b)));
  });

  it("normalizes valid hex accents and falls back to default for anything else", () => {
    expect(normalizeAccent("default")).toBe("default");
    expect(normalizeAccent("#7aa2f7")).toBe("#7AA2F7");
    expect(normalizeAccent(" #abc ")).toBe("#AABBCC");
    expect(normalizeAccent("delft")).toBe("default");
    expect(normalizeAccent("#12345")).toBe("default");
    expect(normalizeAccent(null)).toBe("default");
  });

  it("shows Flynt following the system until something is chosen", () => {
    const root: ThemedRoot = { dataset: {} };
    const choice = createThemeChoice(memoryStorage(), root);
    expect(choice.current).toEqual({
      theme: "flynt",
      scheme: "system",
      accent: "default",
      pageWidth: "normal",
      interfaceSize: "default",
      editorSize: "default",
      showEditorBar: true,
      restoreLayoutOnStartup: false,
    });
    expect(root.dataset).toEqual({ theme: "flynt" });
  });

  it("shows a choice at once and keeps it for the next start", () => {
    const storage = memoryStorage();
    const { root, props } = makeRoot();
    createThemeChoice(storage, root).choose({
      theme: "tokyo-night",
      scheme: "dark",
      accent: "#7aa2f7",
      pageWidth: "wide",
      interfaceSize: "small",
      editorSize: "large",
      showEditorBar: false,
      restoreLayoutOnStartup: true,
    });
    expect(root.dataset).toEqual({
      theme: "tokyo-night",
      scheme: "dark",
      accent: "#7AA2F7",
      pageWidth: "wide",
      interfaceSize: "small",
      editorSize: "large",
    });
    expect(props["--custom-accent"]).toBe("#7AA2F7");
    expect(props["--custom-on-accent"]).toBe("#100e0c");

    const next = makeRoot();
    expect(createThemeChoice(storage, next.root).current).toEqual({
      theme: "tokyo-night",
      scheme: "dark",
      accent: "#7AA2F7",
      pageWidth: "wide",
      interfaceSize: "small",
      editorSize: "large",
      showEditorBar: false,
      restoreLayoutOnStartup: true,
    });
    expect(next.root.dataset).toEqual({
      theme: "tokyo-night",
      scheme: "dark",
      accent: "#7AA2F7",
      pageWidth: "wide",
      interfaceSize: "small",
      editorSize: "large",
    });
    expect(next.props["--custom-accent"]).toBe("#7AA2F7");
  });

  it("clears optional attributes when reset to defaults", () => {
    const { root, props } = makeRoot();
    const saved = JSON.stringify({
      theme: "nord",
      scheme: "light",
      accent: "#2e7de9",
      pageWidth: "full",
      interfaceSize: "large",
      editorSize: "small",
      showEditorBar: false,
      restoreLayoutOnStartup: true,
    });
    const choice = createThemeChoice(memoryStorage({ [THEME_STORAGE_KEY]: saved }), root);
    expect(root.dataset).toEqual({
      theme: "nord",
      scheme: "light",
      accent: "#2E7DE9",
      pageWidth: "full",
      interfaceSize: "large",
      editorSize: "small",
    });
    expect(props["--custom-accent"]).toBe("#2E7DE9");
    expect(props["--custom-on-accent"]).toBe("#faf6e9");
    choice.choose({
      scheme: "system",
      accent: "default",
      pageWidth: "normal",
      interfaceSize: "default",
      editorSize: "default",
    });
    expect(root.dataset).toEqual({ theme: "nord" });
    expect(props).toEqual({});
    choice.reset();
    expect(choice.current).toEqual({
      theme: "flynt",
      scheme: "system",
      accent: "default",
      pageWidth: "normal",
      interfaceSize: "default",
      editorSize: "default",
      showEditorBar: true,
      restoreLayoutOnStartup: false,
    });
    expect(root.dataset).toEqual({ theme: "flynt" });
  });

  it("keeps the valid fields of a saved choice and ignores storage that throws", () => {
    const partial = JSON.stringify({
      theme: "neon",
      scheme: "dark",
      accent: "bogus",
      pageWidth: "wide",
      interfaceSize: "huge",
      showEditorBar: "no",
      restoreLayoutOnStartup: "yes",
    });
    expect(createThemeChoice(memoryStorage({ [THEME_STORAGE_KEY]: partial }), undefined).current).toEqual({
      theme: "flynt",
      scheme: "dark",
      accent: "default",
      pageWidth: "wide",
      interfaceSize: "default",
      editorSize: "default",
      showEditorBar: true,
      restoreLayoutOnStartup: false,
    });
    expect(createThemeChoice(memoryStorage({ [THEME_STORAGE_KEY]: "{" }), undefined).current).toEqual({
      theme: "flynt",
      scheme: "system",
      accent: "default",
      pageWidth: "normal",
      interfaceSize: "default",
      editorSize: "default",
      showEditorBar: true,
      restoreLayoutOnStartup: false,
    });
    const broken: ThemeStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    const choice = createThemeChoice(broken, undefined);
    choice.choose({ theme: "dracula", scheme: "light" });
    expect(choice.current).toEqual({
      theme: "dracula",
      scheme: "light",
      accent: "default",
      pageWidth: "normal",
      interfaceSize: "default",
      editorSize: "default",
      showEditorBar: true,
      restoreLayoutOnStartup: false,
    });
  });
});

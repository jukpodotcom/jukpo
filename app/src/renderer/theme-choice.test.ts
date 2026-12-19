import { describe, expect, it } from "vitest";
import {
  createThemeChoice,
  THEME_STORAGE_KEY,
  THEMES,
  type ThemedRoot,
  type ThemeStorage,
} from "./theme-choice.svelte";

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
  it("offers theme families with distinct ids, Flynt among them", () => {
    const ids = THEMES.map((theme) => theme.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("flynt");
  });

  it("shows Flynt following the system until something is chosen", () => {
    const root: ThemedRoot = { dataset: {} };
    const choice = createThemeChoice(memoryStorage(), root);
    expect(choice.current).toEqual({ theme: "flynt", scheme: "system" });
    expect(root.dataset).toEqual({ theme: "flynt" });
  });

  it("shows a choice at once and keeps it for the next start", () => {
    const storage = memoryStorage();
    const root: ThemedRoot = { dataset: {} };
    createThemeChoice(storage, root).choose({ theme: "tokyo-night", scheme: "dark" });
    expect(root.dataset).toEqual({ theme: "tokyo-night", scheme: "dark" });

    const nextRoot: ThemedRoot = { dataset: {} };
    expect(createThemeChoice(storage, nextRoot).current).toEqual({ theme: "tokyo-night", scheme: "dark" });
    expect(nextRoot.dataset).toEqual({ theme: "tokyo-night", scheme: "dark" });
  });

  it("lets the system pick light or dark again", () => {
    const root: ThemedRoot = { dataset: {} };
    const saved = JSON.stringify({ theme: "nord", scheme: "light" });
    const choice = createThemeChoice(memoryStorage({ [THEME_STORAGE_KEY]: saved }), root);
    expect(root.dataset).toEqual({ theme: "nord", scheme: "light" });
    choice.choose({ theme: "nord", scheme: "system" });
    expect(root.dataset).toEqual({ theme: "nord" });
  });

  it("keeps the valid half of a saved choice and ignores storage that throws", () => {
    const partial = JSON.stringify({ theme: "neon", scheme: "dark" });
    expect(createThemeChoice(memoryStorage({ [THEME_STORAGE_KEY]: partial }), undefined).current).toEqual({
      theme: "flynt",
      scheme: "dark",
    });
    expect(createThemeChoice(memoryStorage({ [THEME_STORAGE_KEY]: "{" }), undefined).current).toEqual({
      theme: "flynt",
      scheme: "system",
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
    expect(choice.current).toEqual({ theme: "dracula", scheme: "light" });
  });
});

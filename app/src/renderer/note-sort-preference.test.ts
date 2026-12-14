import { describe, expect, it } from "vitest";
import {
  NOTE_SORT_STORAGE_KEY,
  readSavedNoteSort,
  writeSavedNoteSort,
  type SortStorage,
} from "./note-sort-preference.svelte";

function memoryStorage(initial: Record<string, string> = {}): SortStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe("note-sort-preference", () => {
  it("defaults to name-asc when storage is empty or holds an invalid value", () => {
    expect(readSavedNoteSort(memoryStorage())).toBe("name-asc");
    expect(readSavedNoteSort(memoryStorage({ [NOTE_SORT_STORAGE_KEY]: "bogus" }))).toBe("name-asc");
  });

  it("reads a saved sort option and writes updates cleanly", () => {
    const storage = memoryStorage({ [NOTE_SORT_STORAGE_KEY]: "updated-desc" });
    expect(readSavedNoteSort(storage)).toBe("updated-desc");

    writeSavedNoteSort("name-desc", storage);
    expect(storage.data.get(NOTE_SORT_STORAGE_KEY)).toBe("name-desc");
    expect(readSavedNoteSort(storage)).toBe("name-desc");
  });

  it("tolerates throwing storage without failing", () => {
    const broken: SortStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(readSavedNoteSort(broken)).toBe("name-asc");
    expect(() => writeSavedNoteSort("created-asc", broken)).not.toThrow();
  });
});

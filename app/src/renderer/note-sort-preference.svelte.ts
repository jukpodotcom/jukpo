// Reactive localStorage-backed Folder/Page sort preference shared by Desktop NoteTree and Mobile workspace.
import { isNoteSort, type NoteSort } from "./tree";

export const NOTE_SORT_STORAGE_KEY = "jukpo.note-sort.v1";

export type SortStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): SortStorage | undefined {
  try {
    return typeof window !== "undefined" ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

export function readSavedNoteSort(storage: SortStorage | undefined = defaultStorage()): NoteSort {
  try {
    const saved = storage?.getItem(NOTE_SORT_STORAGE_KEY);
    if (isNoteSort(saved)) return saved;
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
  return "name-asc";
}

export function writeSavedNoteSort(next: NoteSort, storage: SortStorage | undefined = defaultStorage()): void {
  try {
    storage?.setItem(NOTE_SORT_STORAGE_KEY, next);
  } catch {
    // Ignore storage quota or restriction errors.
  }
}

export function createNoteSortPreference(storage: SortStorage | undefined = defaultStorage()): {
  readonly current: NoteSort;
  choose(next: NoteSort): void;
} {
  let value = $state<NoteSort>(readSavedNoteSort(storage));

  return {
    get current(): NoteSort {
      return value;
    },
    choose(next: NoteSort): void {
      value = next;
      writeSavedNoteSort(next, storage);
    },
  };
}

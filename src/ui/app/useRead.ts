/**
 * Reading from the workspace for a screen: the value of an async read, read
 * again whenever the record has been read again (`revision`) or what is asked
 * for changes. An answer that comes after a newer question was asked is
 * dropped, so a slow read never shows an old Space.
 */
import type { ActivityDay, HistoryRead, HomeView, NotesPageRead, SpaceId, SpaceView } from "../../core";
import { useAsync } from "./useAsync";
import { useSnapshot, useWorkspace } from "./workspace";

function useRead<T>(key: string, read: () => Promise<T>): T | null {
  const { revision } = useSnapshot();
  // `key` and `revision` say when it would answer differently.
  const [value] = useAsync(() => read().then((v) => ({ key, value: v })), [key, revision]);
  // What was read for another Space is not this Space's.
  return value && value.key === key ? value.value : null;
}

/** `null` for no Space: nothing is read, and the answer is null. */
export function useSpaceView(id: SpaceId | null): SpaceView | null {
  const ws = useWorkspace();
  return useRead(`space:${id}`, () => (id ? ws.readSpace(id) : Promise.resolve(null))) as SpaceView | null;
}

/** History's lines: one Space's, or every Space's (null). Only History's page reads them. */
export function useHistory(id: SpaceId | null): HistoryRead | null {
  const ws = useWorkspace();
  return useRead(`history:${id ?? "all"}`, () => ws.readHistory(id));
}

/** A Space's answers and changes by day, for its page's grid. */
export function useActivity(id: SpaceId): readonly ActivityDay[] | null {
  const ws = useWorkspace();
  return useRead(`activity:${id}`, () => ws.readActivity(id));
}

/** The Space's big picture; null while it is read, or if it has none. */
export function useOverview(id: SpaceId): string | null {
  const ws = useWorkspace();
  return useRead(`overview:${id}`, () => ws.readOverview(id));
}

export function useHome(): HomeView | null {
  const ws = useWorkspace();
  return useRead("home", () => ws.readHome());
}

/** All notes' Spaces (their notes are each Space's notebook's: see screens/notes/); null while read, and until the window has read the record. */
export function useNotesPage(): NotesPageRead | null {
  const ws = useWorkspace();
  return useRead("notes", () => ws.readNotesPage());
}

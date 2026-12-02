/**
 * Reading from the workspace for a screen: the value of an async read, read
 * again whenever the record has been read again (`revision`) or what is asked
 * for changes. What was read for one key (another Space) is never shown for
 * another (`useAsync`'s key), so a slow read never shows an old Space.
 */
import type { ActivityDay, HistoryRead, HomeView, NotesPageRead, SpaceId, SpaceView } from "../../core";
import { useAsync } from "./useAsync";
import { useSnapshot, useWorkspace } from "./workspace";

function useRead<T>(key: string, read: () => Promise<T>): T | null {
  const { revision } = useSnapshot();
  return useAsync(read, [revision], { key })[0];
}

/** `null` for no Space: nothing is read, and the answer is null. */
export function useSpaceView(id: SpaceId | null): SpaceView | null {
  const ws = useWorkspace();
  return useRead<SpaceView | null>(`space:${id}`, () => (id ? ws.pages.space(id) : Promise.resolve(null)));
}

/** History's lines: one Space's, or every Space's (null). Only History's page reads them. */
export function useHistory(id: SpaceId | null): HistoryRead | null {
  const ws = useWorkspace();
  return useRead(`history:${id ?? "all"}`, () => ws.pages.history(id));
}

/** A Space's answers and changes by day, for its page's grid. */
export function useActivity(id: SpaceId): readonly ActivityDay[] | null {
  const ws = useWorkspace();
  return useRead(`activity:${id}`, () => ws.pages.activity(id));
}

/** The Space's big picture; null while it is read, or if it has none. */
export function useOverview(id: SpaceId): string | null {
  const ws = useWorkspace();
  return useRead(`overview:${id}`, () => ws.pages.overview(id));
}

export function useHome(): HomeView | null {
  const ws = useWorkspace();
  return useRead("home", () => ws.pages.home());
}

/**
 * All notes' Spaces (their notes are each Space's notebook's: see screens/notes/); null while read, and until the
 * window has read the record.
 */
export function useNotesPage(): NotesPageRead | null {
  const ws = useWorkspace();
  return useRead("notes", () => ws.pages.notes());
}

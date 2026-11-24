/** A Space's notebook (core/notes/notebook.ts) as React reads it: the session is the workspace's, kept while the Space lives, so this only subscribes. */
import { useSyncExternalStore } from "react";
import type { Notebook, NotebookView, SpaceId } from "../../core";
import { useWorkspace } from "../app/workspace";

export function useNotebook(space: SpaceId): { notebook: Notebook; view: NotebookView } {
  const notebook = useWorkspace().notebook(space);
  return { notebook, view: useSyncExternalStore(notebook.subscribe, notebook.snapshot) };
}

/** Which ideas have a note, and nothing else: the same set while that does not change, so a keystroke in a note redraws nothing that only asks this. */
export function useNoted(space: SpaceId): ReadonlySet<string> {
  const notebook = useWorkspace().notebook(space);
  return useSyncExternalStore(notebook.subscribe, notebook.noted);
}

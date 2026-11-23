/** A Space's notebook (core/notebook.ts) as React reads it: the session is the workspace's, kept while the Space lives, so this only subscribes. */
import { useSyncExternalStore } from "react";
import type { Notebook, NotebookView, SpaceId } from "../../core";
import { useWorkspace } from "../workspace";

export function useNotebook(space: SpaceId): { notebook: Notebook; view: NotebookView } {
  const notebook = useWorkspace().notebook(space);
  return { notebook, view: useSyncExternalStore(notebook.subscribe, notebook.snapshot) };
}

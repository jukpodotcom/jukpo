/** A Space's notebook (core/notes/notebook.ts) as React reads it: the session is the workspace's, kept while the Space lives, so this only subscribes. */
import { useCallback, useRef, useSyncExternalStore } from "react";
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

/**
 * Several Spaces' notebooks at once (All notes): each one's view, by Space, the same array while none of them changes. Asking
 * for a Space's notebook makes it (and reads its notes) if the window had none yet.
 */
export function useNotebooks(spaces: readonly SpaceId[]): readonly { readonly space: SpaceId; readonly notebook: Notebook; readonly view: NotebookView }[] {
  const ws = useWorkspace();
  const key = spaces.join(",");
  const last = useRef<{ key: string; views: readonly NotebookView[]; out: { space: SpaceId; notebook: Notebook; view: NotebookView }[] } | null>(null);
  const subscribe = useCallback(
    (listener: () => void) => {
      const offs = key === "" ? [] : key.split(",").map((s) => ws.notebook(s as SpaceId).subscribe(listener));
      return () => offs.forEach((off) => off());
    },
    [ws, key],
  );
  const read = () => {
    const books = spaces.map((s) => ({ space: s, notebook: ws.notebook(s) }));
    const views = books.map((b) => b.notebook.snapshot());
    const had = last.current;
    if (had && had.key === key && had.views.length === views.length && had.views.every((v, i) => v === views[i])) return had.out;
    const out = books.map((b, i) => ({ ...b, view: views[i]! }));
    last.current = { key, views, out };
    return out;
  };
  return useSyncExternalStore(subscribe, read);
}

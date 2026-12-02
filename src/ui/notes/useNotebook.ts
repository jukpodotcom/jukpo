/**
 * A Space's notebook (core/notes/notebook.ts) as React reads it: the session is the workspace's, kept while the Space
 * lives, so this only subscribes.
 */
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import type { Notebook, NotebookView, SpaceId } from "../../core";
import { useSnapshot, useWorkspace } from "../app/workspace";

/** Whether `id` is a Space's id (they all begin "s_"): what `key`, a joined list of them, is split back into. */
const isSpaceId = (id: string): id is SpaceId => id.startsWith("s_");

export function useNotebook(space: SpaceId): { notebook: Notebook; view: NotebookView } {
  const notebook = useWorkspace().notes.notebook(space);
  return { notebook, view: useSyncExternalStore(notebook.subscribe, notebook.snapshot) };
}

/**
 * Which ideas have a note, and nothing else: the same set while that does not change, so a keystroke in a note redraws
 * nothing that only asks this.
 */
export function useNoted(space: SpaceId): ReadonlySet<string> {
  const notebook = useWorkspace().notes.notebook(space);
  return useSyncExternalStore(notebook.subscribe, notebook.noted);
}

/**
 * Several Spaces' notebooks at once (All notes): each one's view, by Space, the same array while none of them changes.
 * Asking for a Space's notebook makes it (and reads its notes) if the window had none yet, so only the Spaces the
 * window lists now are asked for: one in `spaces` that has since gone (archived, held for Undo, deleted, taken by sync)
 * has no notebook here, and none is made again for it. A caller finds each by `space`, never by position.
 */
export function useNotebooks(
  asked: readonly SpaceId[],
): readonly { readonly space: SpaceId; readonly notebook: Notebook; readonly view: NotebookView }[] {
  const ws = useWorkspace();
  const listed = useSnapshot().spaces;
  const spaces = useMemo(() => {
    const live = new Set(listed.map((s) => s.id));
    return asked.filter((id) => live.has(id));
  }, [asked, listed]);
  const key = spaces.join(",");
  const last = useRef<{
    key: string;
    views: readonly NotebookView[];
    out: { space: SpaceId; notebook: Notebook; view: NotebookView }[];
  } | null>(null);
  const subscribe = useCallback(
    (listener: () => void) => {
      const offs = key
        .split(",")
        .filter(isSpaceId)
        .map((s) => ws.notes.notebook(s).subscribe(listener));
      return () => offs.forEach((off) => off());
    },
    [ws, key],
  );
  const read = () => {
    const out = spaces.map((s) => {
      const notebook = ws.notes.notebook(s);
      return { space: s, notebook, view: notebook.snapshot() };
    });
    const views = out.map((b) => b.view);
    const had = last.current;
    if (had && had.key === key && had.views.length === views.length && had.views.every((v, i) => v === views[i]))
      return had.out;
    last.current = { key, views, out };
    return out;
  };
  return useSyncExternalStore(subscribe, read);
}

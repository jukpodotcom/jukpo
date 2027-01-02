// Which overview, Home or a Space or Folder, Desktop shows in place of its panes, and every navigation that changes it.
// A newer navigation cancels an older one still waiting for its Space to open, so a slow load never jumps back.
import { untrack } from "svelte";
import type { NoteKind, NoteSummary } from "../../bridge";
import type { OpenMode } from "../tabs";
import type { WorkspaceController } from "../workspace.svelte";

export type OverviewTarget = { kind: "home" } | { kind: "space" } | { kind: "folder"; folderId: string };

/** Call during component setup, since it keeps the overview in step with the active Space through effects. */
export function createOverviewNav(workspace: WorkspaceController) {
  let current = $state.raw<OverviewTarget | undefined>(undefined);
  let seq = 0;

  const activeSpaceId = $derived(workspace.active?.space.id);
  const folder = $derived.by(() => {
    if (current?.kind !== "folder") return undefined;
    const targetId = current.folderId;
    return workspace.items.folders.find((each) => each.id === targetId);
  });

  // Space and Folder overviews belong to one Space, so they close when another Space, or none, becomes active; Home
  // is cross-Space and stays open across background catalog loads or sign-outs of another Account.
  $effect(() => {
    void activeSpaceId;
    if (untrack(() => current?.kind) !== "home") current = undefined;
  });

  // A Folder deleted while its overview shows falls back to its Space's overview.
  $effect(() => {
    if (current?.kind === "folder" && folder === undefined) current = { kind: "space" };
  });

  function show(next: OverviewTarget | undefined): void {
    seq++;
    current = next;
  }

  function close(): void {
    show(undefined);
  }

  // Enters the Space unless it is already active, and reports whether this navigation is still the latest by then.
  async function reach(accountId: string, spaceId: string): Promise<boolean> {
    const mine = ++seq;
    if (workspace.active?.space.id !== spaceId || workspace.active?.entry.accountId !== accountId) {
      await workspace.spaces.enter(accountId, spaceId);
    }
    return mine === seq && workspace.active?.space.id === spaceId;
  }

  return {
    get current(): OverviewTarget | undefined {
      return current;
    },
    /** The Folder whose overview shows, if one does. */
    get folder() {
      return folder;
    },
    get isOpen(): boolean {
      return current !== undefined;
    },
    show: (next: OverviewTarget) => show(next),
    close,
    /** Cancels a navigation still in flight without changing what shows. */
    cancelPending(): void {
      seq++;
    },
    async openSpace(accountId: string, spaceId: string): Promise<void> {
      if (await reach(accountId, spaceId)) current = { kind: "space" };
    },
    async openPage(accountId: string, spaceId: string, noteId: string, mode: OpenMode): Promise<void> {
      if (!(await reach(accountId, spaceId))) return;
      current = undefined;
      workspace.tabs.open(noteId, mode);
    },
    /** Closes an overview shown over an open Page, or else steps back in the active pane's history. */
    back(): void {
      seq++;
      if (current !== undefined && workspace.tabs.openNote !== undefined) {
        current = undefined;
        return;
      }
      if (workspace.history.canBack) {
        current = undefined;
        workspace.history.back();
      }
    },
    /** Creates a Page or Base and shows it, closing any overview opened while it was being made. */
    async createPage(parentId: string | null, title?: string, kind?: NoteKind): Promise<NoteSummary | undefined> {
      close();
      const created = await workspace.items.createNote(parentId, title, kind);
      current = undefined;
      return created;
    },
  };
}

// Coordinates Space search with OpenNotes flushing so latest edits are searchable without triggering self-refreshes.
import type { SearchResult, WorkspaceBridge } from "../bridge";
import type { OpenNotes } from "./open-notes";

export type SpaceSearch = {
  /** Flushes pending open-Note edits, then searches `spaceId` (optionally scoped to `folderId`). */
  search(spaceId: string, query: string, folderId?: string): Promise<readonly SearchResult[]>;
  /** Refreshes `panel` unless a pre-search flush is currently running. */
  refreshIfIdle(panel: { refresh(): void } | undefined): void;
};

export function createSpaceSearch(
  workspace: Pick<WorkspaceBridge, "search">,
  openNotes: Pick<OpenNotes, "flushAll">,
): SpaceSearch {
  let flushingCount = 0;

  return {
    async search(spaceId: string, query: string, folderId?: string): Promise<readonly SearchResult[]> {
      flushingCount++;
      try {
        await openNotes.flushAll();
      } finally {
        flushingCount--;
      }
      return workspace.search(spaceId, query, undefined, folderId);
    },
    refreshIfIdle(panel: { refresh(): void } | undefined): void {
      if (flushingCount === 0) panel?.refresh();
    },
  };
}

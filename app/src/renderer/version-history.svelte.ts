// One Page's Version history as its dialog shows it: the Versions newest first, the one selected with how the Page has
// changed since, and saving or restoring one. It follows the Page live, and loads land in call order, so a slow read
// never replaces a newer one and the selection survives Versions arriving or thinning out.
import { createSubscriber } from "svelte/reactivity";
import type { Bridge, VersionDetail, VersionDiff, VersionSummary } from "../bridge";

export type VersionedPage = { readonly accountId: string; readonly spaceId: string; readonly noteId: string };

export type VersionHistory = {
  /** The Page's Versions, newest first; undefined until the first load lands. */
  readonly versions: readonly VersionSummary[] | undefined;
  readonly selectedId: string | undefined;
  /** The selected Version with its diff, once read; undefined while reading or when this Device no longer holds it. */
  readonly selected: VersionDetail | undefined;
  /** True when the latest read of the selected Version found it missing (e.g. thinned or erased). */
  readonly missingSelected: boolean;
  /** Whether the selected Version, once read, holds exactly what the Page holds now. */
  readonly matchesPage: boolean;
  readonly busy: "saving" | "restoring" | undefined;
  /** Why the last load, save, or restore failed, until the next one succeeds. */
  readonly error: string | undefined;
  select(versionId: string): void;
  /** Selects the next older (1) or newer (-1) Version, stopping at either end. */
  step(by: 1 | -1): void;
  /** Saves unsaved edits, then the Page as a Version, and selects the Version holding it. */
  save(): Promise<void>;
  /**
   * Saves unsaved edits, then restores the selected Version. Resolves how to take the restore back, which still works
   * after `close`, or undefined when it failed and `error` says why.
   */
  restore(): Promise<(() => Promise<void>) | undefined>;
  /** Stops following the Page; work in flight finishes without changing what is shown. */
  close(): void;
};

// Remote typing arrives as a burst of updates, so the history reloads once the burst settles.
const settleMs = 150;

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Whether a diff from a Version to the Page finds nothing changed. */
export function isUnchanged(diff: VersionDiff): boolean {
  return (
    !diff.title.changed &&
    diff.properties.every((change) => change.kind === "unchanged") &&
    diff.blocks.every((change) => change.kind === "equal")
  );
}

/**
 * Starts following `page`'s Versions at once. `flush` saves the Page's unsaved local edits, so what is compared, saved,
 * and restored includes the last keystrokes.
 */
export function createVersionHistory(
  bridge: Pick<Bridge, "versions" | "onWorkspaceEvent">,
  page: VersionedPage,
  flush: () => Promise<void>,
): VersionHistory {
  const { accountId, spaceId, noteId } = page;
  let versions: readonly VersionSummary[] | undefined;
  let selectedId: string | undefined;
  let selected: VersionDetail | undefined;
  let missingSelected = false;
  let busy: VersionHistory["busy"];
  let error: string | undefined;
  let lists = 0;
  let reads = 0;
  let closed = false;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let notify: (() => void) | undefined;
  const subscribe = createSubscriber((update) => {
    notify = update;
    return () => {
      notify = undefined;
    };
  });

  function changed(): void {
    notify?.();
  }

  function fail(reason: unknown): void {
    if (closed) return;
    error = errorMessage(reason);
    changed();
  }

  async function load(versionId: string | undefined): Promise<void> {
    const mine = ++reads;
    if (selectedId !== versionId || missingSelected) {
      selectedId = versionId;
      selected = undefined;
      missingSelected = false;
      changed();
    }
    if (versionId === undefined) return;
    try {
      const detail = await bridge.versions.read(accountId, spaceId, noteId, versionId);
      if (closed || mine !== reads) return;
      if (detail === null) {
        selected = undefined;
        missingSelected = true;
        changed();
        return;
      }
      selected = detail;
      missingSelected = false;
      changed();
    } catch (reason: unknown) {
      if (closed || mine !== reads) return;
      fail(reason);
    }
  }

  async function reload(prefer?: string): Promise<void> {
    const mine = ++lists;
    // Browsing Versions should still work when saves are paused (e.g. Lease lock or Held Space); Save and Restore
    // still require a clean flush.
    try {
      await flush();
    } catch {
      // Compare against the last saved state on this Device.
    }
    try {
      const listed = await bridge.versions.list(accountId, spaceId, noteId);
      if (closed || mine !== lists) return;
      versions = listed;
      error = undefined;
      changed();
      if (prefer !== undefined && listed.some((version) => version.id === prefer)) {
        await load(prefer);
      } else if (selectedId !== undefined) {
        if (listed.some((version) => version.id === selectedId)) {
          await load(selectedId);
        } else {
          // Keep the selection on the vanished Version so Restore never silently targets a different one.
          reads++;
          selected = undefined;
          missingSelected = true;
          changed();
        }
      } else {
        await load(listed[0]?.id);
      }
    } catch (reason: unknown) {
      if (closed || mine !== lists) return;
      fail(reason);
    }
  }

  const stop = bridge.onWorkspaceEvent((event) => {
    if (event.kind !== "versions-changed" && event.kind !== "note-updated") return;
    if (event.spaceId !== spaceId || event.noteId !== noteId) return;
    clearTimeout(settle);
    settle = setTimeout(() => void reload(), settleMs);
  });
  void reload();

  return {
    get versions() {
      subscribe();
      return versions;
    },
    get selectedId() {
      subscribe();
      return selectedId;
    },
    get selected() {
      subscribe();
      return selected;
    },
    get missingSelected() {
      subscribe();
      return missingSelected;
    },
    get matchesPage() {
      subscribe();
      return selected !== undefined && isUnchanged(selected.diff);
    },
    get busy() {
      subscribe();
      return busy;
    },
    get error() {
      subscribe();
      return error;
    },
    select(versionId) {
      void load(versionId);
    },
    step(by) {
      const list = versions ?? [];
      const at = list.findIndex((version) => version.id === selectedId);
      const next = list[Math.min(Math.max(at + by, 0), list.length - 1)];
      if (next !== undefined && next.id !== selectedId) void load(next.id);
    },
    async save() {
      if (busy !== undefined) return;
      busy = "saving";
      error = undefined;
      changed();
      try {
        await flush();
        const saved = await bridge.versions.save(accountId, spaceId, noteId);
        await reload(saved?.id);
        // Nothing new to save means the newest Version already holds the Page.
        if (saved === null && !closed) await load(versions?.[0]?.id);
      } catch (reason: unknown) {
        fail(reason);
      } finally {
        busy = undefined;
        changed();
      }
    },
    async restore() {
      const versionId = selectedId;
      if (busy !== undefined || versionId === undefined) return undefined;
      busy = "restoring";
      error = undefined;
      changed();
      try {
        await flush();
        const backupId = await bridge.versions.restore(accountId, spaceId, noteId, versionId);
        return async () => {
          await flush();
          await bridge.versions.restore(accountId, spaceId, noteId, backupId);
        };
      } catch (reason: unknown) {
        fail(reason);
        return undefined;
      } finally {
        busy = undefined;
        changed();
      }
    },
    close() {
      closed = true;
      clearTimeout(settle);
      stop();
    },
  };
}

// Tracks a Tab or sidebar Page dragged over Desktop's panes, previews where it would land, and lands it on drop.
// Callers mark each pane's sheet as a target and render its preview; the edge-or-center policy stays in here.
import type { Attachment } from "svelte/attachments";
import { canSplitPane, dropZoneAt, stripFor, type DropZone, type PaneId } from "../split-layout";
import type { WorkspaceController } from "../workspace.svelte";
import type { DraggedTab } from "./TabBar.svelte";

/** Where a drag would land in a pane, and the words the preview shows for it. */
export type PaneDropPreview = { readonly zone: DropZone; readonly label: string };

const tabMime = "application/x-jukpo-tab";
const noteMime = "application/x-jukpo-note";

const zoneLabels: Record<DropZone, string> = {
  left: "Split left",
  right: "Split right",
  top: "Split up",
  bottom: "Split down",
  center: "Open here",
};

/** `onland` runs as a drop lands, before the Tab or Page moves into its pane. */
export function createPaneDrop(tabs: WorkspaceController["tabs"], onland: () => void) {
  let draggingTab = $state<DraggedTab | undefined>(undefined);
  let draggingNoteId = $state<string | undefined>(undefined);
  let hover = $state<{ paneId: PaneId; zone: DropZone } | undefined>(undefined);

  function clear(): void {
    draggingTab = undefined;
    draggingNoteId = undefined;
    hover = undefined;
  }

  // A drag this workspace did not start, such as a file from the desktop, is left to the browser.
  function dragged(event: DragEvent): { isTab: boolean; isNote: boolean } {
    const types = event.dataTransfer?.types;
    return {
      isTab: types?.includes(tabMime) === true && draggingTab !== undefined,
      isNote: types?.includes(noteMime) === true && draggingNoteId !== undefined,
    };
  }

  // A pane too deep to split again takes every drop in its center.
  function zoneFor(event: DragEvent, sheet: HTMLElement, paneId: PaneId): DropZone {
    const zone = dropZoneAt(sheet.getBoundingClientRect(), event.clientX, event.clientY);
    return zone !== "center" && !canSplitPane(tabs.layout, paneId) ? "center" : zone;
  }

  function over(event: DragEvent, sheet: HTMLElement, paneId: PaneId): void {
    const { isTab, isNote } = dragged(event);
    if (!isTab && !isNote) return;
    const zone = zoneFor(event, sheet, paneId);
    if (isTab && draggingTab?.paneId === paneId && zone === "center") {
      if (hover?.paneId === paneId) hover = undefined;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    if (hover?.paneId !== paneId || hover.zone !== zone) {
      hover = { paneId, zone };
    }
  }

  function leave(event: DragEvent, sheet: HTMLElement, paneId: PaneId): void {
    const into = event.relatedTarget;
    if (into instanceof Node && sheet.contains(into)) return;
    if (hover?.paneId === paneId) hover = undefined;
  }

  function drop(event: DragEvent, sheet: HTMLElement, paneId: PaneId): void {
    const { isTab, isNote } = dragged(event);
    if (!isTab && !isNote) return;
    const zone = zoneFor(event, sheet, paneId);
    event.preventDefault();
    event.stopPropagation();
    const tab = draggingTab;
    const noteId = draggingNoteId;
    clear();
    onland();
    if (isTab && tab !== undefined) {
      if (zone === "center") {
        if (tab.paneId !== paneId) {
          tabs.moveAcross(tab.paneId, tab.index, paneId, stripFor(tabs.layout, paneId).tabs.length);
        }
      } else {
        tabs.splitWithTab(tab.paneId, tab.index, paneId, zone);
      }
    } else if (isNote && noteId !== undefined) {
      if (zone === "center") {
        tabs.open(noteId, "current", paneId);
      } else {
        tabs.splitWithNote(noteId, paneId, zone);
      }
    }
  }

  return {
    get draggingTab(): DraggedTab | undefined {
      return draggingTab;
    },
    get draggingNoteId(): string | undefined {
      return draggingNoteId;
    },
    dragTab(tab: DraggedTab | undefined): void {
      draggingTab = tab;
      if (tab === undefined) hover = undefined;
    },
    dragNote(noteId: string | undefined): void {
      draggingNoteId = noteId;
      if (noteId === undefined) hover = undefined;
    },
    clear,
    /** Lands a sidebar Page dropped on a pane's Tab bar at `toGap`. */
    landInStrip(noteId: string, paneId: PaneId, toGap: number): void {
      clear();
      onland();
      tabs.insertNote(noteId, paneId, toGap);
    },
    previewFor(paneId: PaneId): PaneDropPreview | undefined {
      if (hover?.paneId !== paneId) return undefined;
      const zone = hover.zone;
      const label = zone === "center" && draggingTab !== undefined ? "Move here" : zoneLabels[zone];
      return { zone, label };
    },
    /** Makes a pane's sheet take drops for that pane, catching them before anything inside it does. */
    target(paneId: PaneId): Attachment<HTMLElement> {
      return (sheet) => {
        const onover = (event: DragEvent): void => over(event, sheet, paneId);
        const onleave = (event: DragEvent): void => leave(event, sheet, paneId);
        const ondrop = (event: DragEvent): void => drop(event, sheet, paneId);
        sheet.addEventListener("dragover", onover, { capture: true });
        sheet.addEventListener("dragleave", onleave);
        sheet.addEventListener("drop", ondrop, { capture: true });
        return () => {
          sheet.removeEventListener("dragover", onover, { capture: true });
          sheet.removeEventListener("dragleave", onleave);
          sheet.removeEventListener("drop", ondrop, { capture: true });
        };
      };
    },
  };
}

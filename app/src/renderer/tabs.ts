import { currentEntry, emptyHistory, pruneHistory, pushHistory, type NavHistory } from "./nav-history";

// Pure tab strip state machine for open Notes in a Space (always keeps at least one tab slot). A tab is nothing but its
// Back/Forward history, so the Note it shows is always the history's current entry and the two can never disagree.
export type OpenMode = "current" | "new-tab";

export type TabStrip = {
  /** Each tab's history; a tab with an empty history is a blank "New tab". */
  readonly tabs: readonly NavHistory[];
  readonly active: number;
};

export function emptyTabs(): TabStrip {
  return { tabs: [emptyHistory()], active: 0 };
}

/** The Note `tab` shows, or null for a blank tab. */
export function tabNoteId(tab: NavHistory): string | null {
  return currentEntry(tab) ?? null;
}

/** The Note each tab shows, in order, null for a blank tab. */
export function tabNotes(strip: TabStrip): (string | null)[] {
  return strip.tabs.map(tabNoteId);
}

export function activeNoteId(strip: TabStrip): string | undefined {
  return currentEntry(activeHistory(strip));
}

export function activeHistory(strip: TabStrip): NavHistory {
  return strip.tabs[strip.active] ?? emptyHistory();
}

export function openModeForEvent(event: { metaKey: boolean; ctrlKey: boolean; button: number }): OpenMode {
  return event.metaKey || event.ctrlKey || event.button === 1 ? "new-tab" : "current";
}

function withActive(strip: TabStrip, tab: NavHistory): TabStrip {
  const tabs = [...strip.tabs];
  tabs[strip.active] = tab;
  return { tabs, active: strip.active };
}

export function openTab(strip: TabStrip, noteId: string, mode: OpenMode = "current"): TabStrip {
  if (mode === "current") {
    // The active tab wins over an earlier one that Back/Forward left on the same Note.
    if (activeNoteId(strip) === noteId) return strip;
    const existing = strip.tabs.findIndex((tab) => tabNoteId(tab) === noteId);
    if (existing !== -1) return { tabs: strip.tabs, active: existing };
    return withActive(strip, pushHistory(activeHistory(strip), noteId));
  }

  // Opening in a new tab reuses the active slot only when it is blank.
  if (activeNoteId(strip) === undefined) return withActive(strip, pushHistory(activeHistory(strip), noteId));
  return { tabs: [...strip.tabs, pushHistory(emptyHistory(), noteId)], active: strip.tabs.length };
}

export function selectTab(strip: TabStrip, index: number): TabStrip {
  if (index < 0 || index >= strip.tabs.length || index === strip.active) return strip;
  return { tabs: strip.tabs, active: index };
}

export function addEmptyTab(strip: TabStrip): TabStrip {
  return { tabs: [...strip.tabs, emptyHistory()], active: strip.tabs.length };
}

export function closeTab(strip: TabStrip, index: number): TabStrip {
  if (index < 0 || index >= strip.tabs.length) return strip;
  if (strip.tabs.length === 1) return activeNoteId(strip) === undefined ? strip : emptyTabs();
  const tabs = strip.tabs.filter((_, i) => i !== index);
  const active = index < strip.active ? strip.active - 1 : Math.min(strip.active, tabs.length - 1);
  return { tabs, active };
}

export function closeOtherTabs(strip: TabStrip, keepIndex: number): TabStrip {
  const kept = strip.tabs[keepIndex];
  return kept === undefined ? strip : { tabs: [kept], active: 0 };
}

export function moveTab(strip: TabStrip, fromIndex: number, toGap: number): TabStrip {
  const moved = strip.tabs[fromIndex];
  if (moved === undefined) return strip;
  const clampedGap = Math.max(0, Math.min(toGap, strip.tabs.length));
  if (clampedGap === fromIndex || clampedGap === fromIndex + 1) return strip;

  const tabs = strip.tabs.filter((_, i) => i !== fromIndex);
  const insertAt = clampedGap > fromIndex ? clampedGap - 1 : clampedGap;
  tabs.splice(insertAt, 0, moved);

  let active = strip.active;
  if (strip.active === fromIndex) {
    active = insertAt;
  } else if (fromIndex < strip.active && insertAt >= strip.active) {
    active = strip.active - 1;
  } else if (fromIndex > strip.active && insertAt <= strip.active) {
    active = strip.active + 1;
  }
  return { tabs, active };
}

export function stepTabHistory(strip: TabStrip, step: (history: NavHistory) => NavHistory): TabStrip {
  const current = activeHistory(strip);
  const next = step(current);
  if (next === current || currentEntry(next) === undefined) return strip;
  return withActive(strip, next);
}

/** `strip` without tabs showing a Note missing from `validNoteIds`, and without such Notes in any tab's history. */
export function pruneMissingNotes(strip: TabStrip, validNoteIds: ReadonlySet<string>): TabStrip {
  let changed = false;
  const tabs: NavHistory[] = [];
  let active = strip.active;

  strip.tabs.forEach((tab, i) => {
    const noteId = tabNoteId(tab);
    if (noteId !== null && !validNoteIds.has(noteId)) {
      changed = true;
      if (i < strip.active) active -= 1;
      return;
    }
    const pruned = pruneHistory(tab, validNoteIds);
    if (pruned !== tab) changed = true;
    tabs.push(pruned);
  });

  if (!changed) return strip;
  if (tabs.length === 0) return emptyTabs();
  return { tabs, active: Math.max(0, Math.min(active, tabs.length - 1)) };
}

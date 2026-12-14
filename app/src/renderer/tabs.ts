import { currentEntry, emptyHistory, pruneHistory, pushHistory, type NavHistory } from "./nav-history";

// Pure tab strip state machine for open Notes in a Space (always keeps at least one tab slot, each with its own history).
export type OpenMode = "current" | "new-tab";

export type TabStrip = {
  readonly notes: readonly (string | null)[];
  readonly histories: readonly NavHistory[];
  readonly active: number;
};

export function emptyTabs(): TabStrip {
  return { notes: [null], histories: [emptyHistory()], active: 0 };
}

export function activeNoteId(strip: TabStrip): string | undefined {
  const id = strip.notes[strip.active];
  return id === null || id === undefined ? undefined : id;
}

export function activeHistory(strip: TabStrip): NavHistory {
  return strip.histories[strip.active] ?? emptyHistory();
}

export function openModeForEvent(event: { metaKey: boolean; ctrlKey: boolean; button: number }): OpenMode {
  return event.metaKey || event.ctrlKey || event.button === 1 ? "new-tab" : "current";
}

export function openTab(strip: TabStrip, noteId: string, mode: OpenMode = "current"): TabStrip {
  if (mode === "current") {
    const existing = strip.notes.indexOf(noteId);
    if (existing !== -1) {
      return existing === strip.active ? strip : { notes: strip.notes, histories: strip.histories, active: existing };
    }
    const nextNotes = [...strip.notes];
    const nextHistories = [...strip.histories];
    nextNotes[strip.active] = noteId;
    nextHistories[strip.active] = pushHistory(activeHistory(strip), noteId);
    return { notes: nextNotes, histories: nextHistories, active: strip.active };
  }

  // Opening in a new tab reuses an empty slot only if the current active slot is empty.
  if (strip.notes[strip.active] === null) {
    const nextNotes = [...strip.notes];
    const nextHistories = [...strip.histories];
    nextNotes[strip.active] = noteId;
    nextHistories[strip.active] = pushHistory(activeHistory(strip), noteId);
    return { notes: nextNotes, histories: nextHistories, active: strip.active };
  }

  return {
    notes: [...strip.notes, noteId],
    histories: [...strip.histories, pushHistory(emptyHistory(), noteId)],
    active: strip.notes.length,
  };
}

export function selectTab(strip: TabStrip, index: number): TabStrip {
  if (index < 0 || index >= strip.notes.length || index === strip.active) return strip;
  return { notes: strip.notes, histories: strip.histories, active: index };
}

export function addEmptyTab(strip: TabStrip): TabStrip {
  return {
    notes: [...strip.notes, null],
    histories: [...strip.histories, emptyHistory()],
    active: strip.notes.length,
  };
}

export function closeTab(strip: TabStrip, index: number): TabStrip {
  if (index < 0 || index >= strip.notes.length) return strip;
  if (strip.notes.length === 1) {
    return strip.notes[0] === null ? strip : emptyTabs();
  }
  const nextNotes = strip.notes.filter((_, i) => i !== index);
  const nextHistories = strip.histories.filter((_, i) => i !== index);
  const nextActive = index < strip.active ? strip.active - 1 : Math.min(strip.active, nextNotes.length - 1);
  return { notes: nextNotes, histories: nextHistories, active: nextActive };
}

export function closeOtherTabs(strip: TabStrip, keepIndex: number): TabStrip {
  const kept = strip.notes[keepIndex];
  const keptHistory = strip.histories[keepIndex];
  if (kept === undefined || keptHistory === undefined) return strip;
  return { notes: [kept], histories: [keptHistory], active: 0 };
}

export function moveTab(strip: TabStrip, fromIndex: number, toGap: number): TabStrip {
  if (fromIndex < 0 || fromIndex >= strip.notes.length) return strip;
  const clampedGap = Math.max(0, Math.min(toGap, strip.notes.length));
  if (clampedGap === fromIndex || clampedGap === fromIndex + 1) return strip;

  const moved = strip.notes[fromIndex];
  const movedHistory = strip.histories[fromIndex];
  if (moved === undefined || movedHistory === undefined) return strip;

  const remaining = strip.notes.filter((_, i) => i !== fromIndex);
  const remainingHistories = strip.histories.filter((_, i) => i !== fromIndex);
  const insertAt = clampedGap > fromIndex ? clampedGap - 1 : clampedGap;
  remaining.splice(insertAt, 0, moved);
  remainingHistories.splice(insertAt, 0, movedHistory);

  let nextActive = strip.active;
  if (strip.active === fromIndex) {
    nextActive = insertAt;
  } else if (fromIndex < strip.active && insertAt >= strip.active) {
    nextActive = strip.active - 1;
  } else if (fromIndex > strip.active && insertAt <= strip.active) {
    nextActive = strip.active + 1;
  }
  return { notes: remaining, histories: remainingHistories, active: nextActive };
}

export function stepTabHistory(strip: TabStrip, step: (history: NavHistory) => NavHistory): TabStrip {
  const current = activeHistory(strip);
  const next = step(current);
  if (next === current) return strip;
  const noteId = currentEntry(next);
  if (noteId === undefined) return strip;
  const nextNotes = [...strip.notes];
  const nextHistories = [...strip.histories];
  nextNotes[strip.active] = noteId;
  nextHistories[strip.active] = next;
  return { notes: nextNotes, histories: nextHistories, active: strip.active };
}

export function pruneMissingNotes(strip: TabStrip, validNoteIds: ReadonlySet<string>): TabStrip {
  let changed = false;
  const kept: (string | null)[] = [];
  const keptHistories: NavHistory[] = [];
  let nextActive = strip.active;

  for (let i = 0; i < strip.notes.length; i += 1) {
    const id = strip.notes[i];
    if (id === undefined) continue;
    if (id !== null && !validNoteIds.has(id)) {
      changed = true;
      if (i < strip.active) nextActive -= 1;
      continue;
    }
    const existingHistory = strip.histories[i] ?? emptyHistory();
    const prunedHistory = pruneHistory(existingHistory, validNoteIds);
    if (prunedHistory !== existingHistory) changed = true;
    kept.push(id);
    keptHistories.push(prunedHistory);
  }

  if (!changed) return strip;
  if (kept.length === 0) return emptyTabs();
  return { notes: kept, histories: keptHistories, active: Math.max(0, Math.min(nextActive, kept.length - 1)) };
}

// Pure tab strip state machine for open Notes in a Space (always keeps at least one tab slot).
export type OpenMode = "current" | "new-tab";

export type TabStrip = {
  readonly notes: readonly (string | null)[];
  readonly active: number;
};

export function emptyTabs(): TabStrip {
  return { notes: [null], active: 0 };
}

export function activeNoteId(strip: TabStrip): string | undefined {
  const id = strip.notes[strip.active];
  return id === null || id === undefined ? undefined : id;
}

export function openModeForEvent(event: { metaKey: boolean; ctrlKey: boolean; button: number }): OpenMode {
  return event.metaKey || event.ctrlKey || event.button === 1 ? "new-tab" : "current";
}

export function openTab(strip: TabStrip, noteId: string, mode: OpenMode = "current"): TabStrip {
  if (mode === "current") {
    const existing = strip.notes.indexOf(noteId);
    if (existing !== -1) {
      return existing === strip.active ? strip : { notes: strip.notes, active: existing };
    }
    const next = [...strip.notes];
    next[strip.active] = noteId;
    return { notes: next, active: strip.active };
  }

  // Opening in a new tab reuses an empty slot only if the current active slot is empty.
  if (strip.notes[strip.active] === null) {
    const next = [...strip.notes];
    next[strip.active] = noteId;
    return { notes: next, active: strip.active };
  }

  return { notes: [...strip.notes, noteId], active: strip.notes.length };
}

export function selectTab(strip: TabStrip, index: number): TabStrip {
  if (index < 0 || index >= strip.notes.length || index === strip.active) return strip;
  return { notes: strip.notes, active: index };
}

export function addEmptyTab(strip: TabStrip): TabStrip {
  return { notes: [...strip.notes, null], active: strip.notes.length };
}

export function closeTab(strip: TabStrip, index: number): TabStrip {
  if (index < 0 || index >= strip.notes.length) return strip;
  if (strip.notes.length === 1) {
    return strip.notes[0] === null ? strip : emptyTabs();
  }
  const next = strip.notes.filter((_, i) => i !== index);
  const nextActive = index < strip.active ? strip.active - 1 : Math.min(strip.active, next.length - 1);
  return { notes: next, active: nextActive };
}

export function closeOtherTabs(strip: TabStrip, keepIndex: number): TabStrip {
  const kept = strip.notes[keepIndex];
  if (kept === undefined) return strip;
  return { notes: [kept], active: 0 };
}

export function moveTab(strip: TabStrip, fromIndex: number, toGap: number): TabStrip {
  if (fromIndex < 0 || fromIndex >= strip.notes.length) return strip;
  const clampedGap = Math.max(0, Math.min(toGap, strip.notes.length));
  if (clampedGap === fromIndex || clampedGap === fromIndex + 1) return strip;

  const moved = strip.notes[fromIndex];
  if (moved === undefined) return strip;

  const remaining = strip.notes.filter((_, i) => i !== fromIndex);
  const insertAt = clampedGap > fromIndex ? clampedGap - 1 : clampedGap;
  remaining.splice(insertAt, 0, moved);

  let nextActive = strip.active;
  if (strip.active === fromIndex) {
    nextActive = insertAt;
  } else if (fromIndex < strip.active && insertAt >= strip.active) {
    nextActive = strip.active - 1;
  } else if (fromIndex > strip.active && insertAt <= strip.active) {
    nextActive = strip.active + 1;
  }
  return { notes: remaining, active: nextActive };
}

export function pruneMissingNotes(strip: TabStrip, validNoteIds: ReadonlySet<string>): TabStrip {
  let changed = false;
  const kept: (string | null)[] = [];
  let nextActive = strip.active;

  for (let i = 0; i < strip.notes.length; i += 1) {
    const id = strip.notes[i];
    if (id === undefined) continue;
    if (id !== null && !validNoteIds.has(id)) {
      changed = true;
      if (i < strip.active) nextActive -= 1;
      continue;
    }
    kept.push(id);
  }

  if (!changed) return strip;
  if (kept.length === 0) return emptyTabs();
  return { notes: kept, active: Math.max(0, Math.min(nextActive, kept.length - 1)) };
}

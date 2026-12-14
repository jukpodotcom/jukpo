// Back and Forward through the Notes a writer has viewed in one Space, as a browser does through pages. Pure state:
// the caller opens whichever Note `goBack` or `goForward` lands on.

/** The Notes viewed, oldest first, and which of them is showing; `index` is -1 only when `entries` is empty. */
export type NavHistory = { readonly entries: readonly string[]; readonly index: number };

// Enough for a long session without growing forever.
const maxEntries = 100;

export function emptyHistory(): NavHistory {
  return { entries: [], index: -1 };
}

/** The Note `history` is showing, if any. */
export function currentEntry(history: NavHistory): string | undefined {
  return history.entries[history.index];
}

/** `history` after viewing `noteId`, which drops anything Forward held; viewing the Note already showing changes nothing. */
export function pushHistory(history: NavHistory, noteId: string): NavHistory {
  if (currentEntry(history) === noteId) return history;
  const entries = [...history.entries.slice(0, history.index + 1), noteId].slice(-maxEntries);
  return { entries, index: entries.length - 1 };
}

/** Whether Back has a Note to show while `showing` is open; from a blank tab, that is the Note viewed last. */
export function canGoBack(history: NavHistory, showing: string | undefined): boolean {
  return showing === undefined ? currentEntry(history) !== undefined : history.index > 0;
}

export function canGoForward(history: NavHistory): boolean {
  return history.index < history.entries.length - 1;
}

/** `history` after Back from `showing`; from a blank tab it stays on the Note viewed last, for the tab to show. */
export function goBack(history: NavHistory, showing: string | undefined): NavHistory {
  if (showing === undefined || !canGoBack(history, showing)) return history;
  return { entries: history.entries, index: history.index - 1 };
}

export function goForward(history: NavHistory): NavHistory {
  return canGoForward(history) ? { entries: history.entries, index: history.index + 1 } : history;
}

/**
 * `history` without the Notes missing from `validIds`, such as deleted ones, merging the neighbors that meet. It stays
 * on the same Note, or on the nearest earlier one left when that Note went.
 */
export function pruneHistory(history: NavHistory, validIds: ReadonlySet<string>): NavHistory {
  const entries: string[] = [];
  let index = -1;
  history.entries.forEach((noteId, at) => {
    if (validIds.has(noteId) && entries.at(-1) !== noteId) entries.push(noteId);
    if (at <= history.index) index = entries.length - 1;
  });
  if (entries.length === history.entries.length) return history;
  return { entries, index: entries.length === 0 ? -1 : Math.max(index, 0) };
}

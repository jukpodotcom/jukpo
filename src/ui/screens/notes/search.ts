/** All notes' search field: its id, and putting the cursor in it from anywhere (Ctrl+Shift+F), once the page is there. */

export const SEARCH_ID = "all-notes-search";

/**
 * Puts the cursor in the search once it is on the page (it may take a moment: the page may just have been opened), and keeps
 * it there while the page settles (a note being opened beside it must not take it): until it has stayed for a few beats. The
 * page left before then (the field there, then gone) ends it: All notes opened again later, a note chosen in the window's search
 * say, keeps the cursor where that put it.
 */
export function focusSearch(): void {
  let tries = 0;
  let held = 0;
  let seen = false;
  let selected = false;
  const find = setInterval(() => {
    const field = document.getElementById(SEARCH_ID) as HTMLInputElement | null;
    if (!field && seen) return clearInterval(find);
    if (field && document.activeElement !== field) {
      held = 0;
      field.focus();
      // What was there is selected once, so typing replaces it; never again, or what the learner has typed since would go.
      if (!selected) field.select();
      selected = true;
    } else if (field) held++;
    seen ||= field !== null;
    if (held >= 4 || ++tries > 40) clearInterval(find);
  }, 40);
}

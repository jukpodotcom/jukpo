/** All notes' search field: its id, and putting the cursor in it from anywhere (Ctrl+Shift+F), once the page is there. */

export const SEARCH_ID = "all-notes-search";

/** A request not yet met: the page was asked for and its field is not on it yet. */
let wanted = false;

/**
 * Puts the cursor in the search, once: now when the field is on the page, else when it mounts (`searchMounted`, the
 * field's ref; the page may just have been opened). What is there is selected, so typing replaces it. After that the
 * focus is the learner's: a Tab or a click away wins.
 */
export function focusSearch(): void {
  const field = document.getElementById(SEARCH_ID);
  if (field instanceof HTMLInputElement) take(field);
  else wanted = true;
}

/** The search field's ref: meets a request made before it was on the page. */
export function searchMounted(field: HTMLInputElement | null): void {
  if (field && wanted) take(field);
}

function take(field: HTMLInputElement): void {
  wanted = false;
  field.focus();
  field.select();
}

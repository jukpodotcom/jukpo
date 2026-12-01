/**
 * All notes' search field: its id, and Ctrl+Shift+F's request for the cursor in it.
 *
 * The shell owns the key (`askSearch`, from whatever page is shown); the page meets the request (`searchVisit`) and the
 * field takes it (`searchMounted`). A request lasts no longer than the visit it was made for: met once, spent by a page
 * with no field to take it (`dropSearch`), and gone when the page is left, so a later visit never takes the focus.
 */

export const SEARCH_ID = "all-notes-search";

/** A request not yet met: asked for, and the field is not on the page yet. */
let wanted = false;
/** The page while it is shown: what it does with a request (show its list, say). */
let page: (() => void) | null = null;

/** Ctrl+Shift+F: the cursor to the search, now if the field is there, else when it mounts. The shell shows the page. */
export function askSearch(): void {
  wanted = true;
  const field = document.getElementById(SEARCH_ID);
  if (field instanceof HTMLInputElement) take(field);
  page?.();
}

/**
 * All notes is shown: `onAsk` hears each request while it is, a request made just before included. Returns the visit's
 * end, which drops a request not met. (A page put back at once, as React's strict mode does, is the same visit.)
 */
export function searchVisit(onAsk: () => void): () => void {
  page = onAsk;
  if (wanted) onAsk();
  return () => {
    if (page === onAsk) page = null;
    queueMicrotask(() => {
      if (page === null) wanted = false;
    });
  };
}

/** The page has no search to put the cursor in (nothing written yet): the request is spent. */
export function dropSearch(): void {
  wanted = false;
}

/**
 * The search field's ref: meets a request made before it was on the page. What is there is selected, so typing replaces
 * it. After that the focus is the learner's: a Tab or a click away wins.
 */
export function searchMounted(field: HTMLInputElement | null): void {
  if (field && wanted) take(field);
}

function take(field: HTMLInputElement): void {
  wanted = false;
  field.focus();
  field.select();
}

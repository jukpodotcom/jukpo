// Where focus goes back to when a dialog closes, even if the element focused before it opened was inside a popup, such
// as a menu, that closed meanwhile: focus then goes to the element that popup took it from.
const openers = new WeakMap<Element, Element>();

/** Records that `popup` took focus from `opener`; call it as the popup takes focus. */
export function rememberOpener(popup: Element, opener: Element | null): void {
  if (opener !== null) openers.set(popup, opener);
}

/** Focuses `element`, or, once it left the page with a popup, the element that popup took focus from. */
export function returnFocus(element: Element | null): void {
  let target = element;
  while (target !== null && !target.isConnected) target = openerOf(target);
  if (target instanceof HTMLElement) target.focus();
}

/** Returns focus on the next frame unless focus has already moved to another control (e.g. a newly opened dialog). */
export function scheduleFocusReturn(element: Element | null): void {
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (active === null || active === document.body || active === document.documentElement) {
      returnFocus(element);
    }
  });
}

// A removed popup keeps its own elements, so the popup holding `element` is still among its ancestors.
function openerOf(element: Element): Element | null {
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    const opener = openers.get(at);
    if (opener !== undefined) return opener;
  }
  return null;
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled], [type="radio"]:not(:checked)), [tabindex]:not([tabindex="-1"])';

/** Handles Escape dismissal and Tab focus wrapping for modal dialogs. */
export function trapModalKeydown(event: KeyboardEvent, dialog: HTMLElement | undefined, onclose: () => void): void {
  if (event.key === "Escape") {
    event.preventDefault();
    onclose();
    return;
  }
  if (event.key !== "Tab" || dialog === undefined) return;
  const focusables = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (first === undefined || last === undefined) return;
  const active = document.activeElement;
  if (!dialog.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && (active === first || active === dialog)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

// Cleans HTML pasted into a Note before the editor reads it, so a page copied from the web can never bring in a frame,
// script, form, event handler, or inline style, whatever the editor's schema would later have kept of it.
import DOMPurify from "dompurify";

const forbiddenTags = ["iframe", "object", "embed", "form", "input", "script", "style", "svg", "math"];

/** `html` with every frame, script, form, event handler, and inline style removed; empty where no DOM can check it. */
export function sanitizePastedHtml(html: string): string {
  if (!DOMPurify.isSupported) return "";
  // A Table's column widths travel in ProseMirror's own `colwidth`, never in a style.
  return DOMPurify.sanitize(html, { FORBID_TAGS: forbiddenTags, FORBID_ATTR: ["style"], ADD_ATTR: ["colwidth"] });
}

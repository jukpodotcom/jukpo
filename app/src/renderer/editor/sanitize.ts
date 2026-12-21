// Cleans HTML pasted into a Note before the editor reads it, so a page copied from the web can never bring in a frame,
// player, script, form, event handler, or inline style, whatever the editor's schema would later have kept of it.
import DOMPurify from "dompurify";

// A Note plays only its own Attachments, so a pasted page's players, and the web sources they name, go too.
const forbiddenTags = [
  ...["iframe", "object", "embed", "audio", "video", "source", "track"],
  ...["form", "input", "script", "style", "svg", "math"],
];

/** `html` without frames, players, scripts, forms, event handlers, or inline styles; empty where no DOM can check. */
export function sanitizePastedHtml(html: string): string {
  if (!DOMPurify.isSupported) return "";
  // A Table's column widths travel in ProseMirror's own `colwidth`, never in a style.
  return DOMPurify.sanitize(html, { FORBID_TAGS: forbiddenTags, FORBID_ATTR: ["style"], ADD_ATTR: ["colwidth"] });
}

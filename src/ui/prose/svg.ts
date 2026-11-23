/**
 * The one gate between Mermaid's SVG and the page: a strict allow-list, applied to the text
 * Mermaid produced, before it is put in the document.
 *
 * Hides: DOMPurify and its configuration. What passes: SVG elements and attributes of
 * DOMPurify's SVG profile (and its filters), plus `<style>` (Mermaid's colours are CSS)
 * whose text is checked. What does not: scripts, `foreignObject` (HTML inside the SVG),
 * images, links, animation, event handlers, and any `href` that leaves the picture
 * (only `#fragment` references to the picture's own parts, such as an arrowhead, stay),
 * and CSS that could fetch (`@import`, `url()` of anything but `#…`) or run (`expression`, `javascript:`).
 *
 * What a caller may rely on: the result is "" or an `<svg>` that, put in the page, loads
 * nothing and runs nothing.
 */
import DOMPurify from "dompurify";

const SAFE_CSS = /@import|expression\s*\(|javascript:|behavior\s*:|-moz-binding|url\(\s*(?!["']?#)/i;

let configured = false;
function configure(): void {
  if (configured) return;
  configured = true;
  DOMPurify.addHook("uponSanitizeElement", (node, data) => {
    if (data.tagName === "style" && SAFE_CSS.test(node.textContent ?? "")) node.parentNode?.removeChild(node);
  });
  DOMPurify.addHook("uponSanitizeAttribute", (_node, data) => {
    if ((data.attrName === "href" || data.attrName === "xlink:href") && !data.attrValue.startsWith("#")) data.keepAttr = false;
    if (data.attrName === "style" && SAFE_CSS.test(data.attrValue)) data.keepAttr = false;
  });
}

/** `svg` with everything but a plain picture taken out. */
export function sanitizeSvg(svg: string): string {
  configure();
  const clean = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ["style"],
    FORBID_TAGS: ["script", "foreignObject", "image", "a", "animate", "animateMotion", "animateTransform", "set", "iframe", "use", "audio", "video"],
    FORBID_ATTR: ["onload", "onclick", "onerror"],
    KEEP_CONTENT: false,
  });
  return clean.trimStart().startsWith("<svg") ? clean : "";
}

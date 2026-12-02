/**
 * The one gate between Mermaid's SVG and the page: a strict allow-list, applied to the text
 * Mermaid produced, before it is put in the document.
 *
 * Hides: DOMPurify (a private instance, so no hook of ours reaches anyone else's use of it) and its
 * configuration. What passes: SVG elements and attributes of DOMPurify's SVG profile (and its filters),
 * plus one `<style>` kind, Mermaid's own: every rule scoped to the diagram's id (`#diagram-N …`), plus
 * `@keyframes`. What does not: scripts, `foreignObject` (HTML inside the SVG), images, links, animation
 * elements, event handlers, any `href` that leaves the picture (only `#fragment` references stay),
 * any attribute or CSS value that could fetch (`url()` of anything but `#…`, `image-set`, `@import`),
 * and CSS escapes (`\75rl` spells `url`), which no diagram needs.
 *
 * What a caller may rely on: the result is "" or an `<svg>` that, put in the page, loads nothing,
 * runs nothing and styles nothing outside itself.
 */
import createPurify from "dompurify";

/** The start of the id of every diagram's `<svg>`; its rules are scoped by it. */
export const DIAGRAM_ID = "diagram-";

const FETCHES = /@import|image-set|expression\s*\(|javascript:|behavior\s*:|-moz-binding|\\|url\(\s*(?!["']?#)/i;

/** Whether a `<style>`'s text is only rules scoped to a diagram (and keyframes) and fetches nothing. */
function scopedCss(css: string): boolean {
  if (FETCHES.test(css)) return false;
  let depth = 0;
  let prelude = "";
  for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, "")) {
    if (ch === "{") {
      if (depth === 0) {
        const p = prelude.trim();
        const ok = p.startsWith("@")
          ? /^@(-webkit-)?keyframes\s/.test(p)
          : p.split(",").every((sel) => new RegExp(`^#${DIAGRAM_ID}\\d+(?![\\w-])`).test(sel.trim()));
        if (!ok) return false;
      }
      depth++;
      prelude = "";
    } else if (ch === "}") {
      depth--;
      prelude = "";
    } else if (depth === 0) prelude += ch;
  }
  return depth === 0 && prelude.trim() === "";
}

type Purify = ReturnType<typeof createPurify>;
let purify: Purify | null = null;
function instance(): Purify {
  if (purify) return purify;
  purify = createPurify(window);
  purify.addHook("uponSanitizeElement", (node, data) => {
    if (data.tagName === "style" && !scopedCss(node.textContent ?? "")) node.parentNode?.removeChild(node);
  });
  purify.addHook("uponSanitizeAttribute", (_node, data) => {
    if ((data.attrName === "href" || data.attrName === "xlink:href") && !data.attrValue.startsWith("#"))
      data.keepAttr = false;
    if (FETCHES.test(data.attrValue)) data.keepAttr = false;
  });
  return purify;
}

/** `svg` with everything but a plain picture taken out. */
export function sanitizeSvg(svg: string): string {
  const clean = instance().sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ["style"],
    FORBID_TAGS: [
      "script",
      "foreignObject",
      "image",
      "a",
      "animate",
      "animateMotion",
      "animateTransform",
      "set",
      "iframe",
      "use",
      "audio",
      "video",
    ],
    FORBID_ATTR: ["onload", "onclick", "onerror"],
    KEEP_CONTENT: false,
  });
  return clean.trimStart().startsWith("<svg") ? clean : "";
}

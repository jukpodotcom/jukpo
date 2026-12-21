// The diagram a ```mermaid code block draws, kept in step with its source and the App's light or dark scheme. Hides
// Mermaid, which loads only once a Page shows a diagram and draws without touching the page, and how its drawing is
// sanitized and shown as a picture without the inline styles the strict Content-Security-Policy refuses.
import DOMPurify from "dompurify";

/** The diagram under one Mermaid code block. */
export type MermaidPreview = {
  /** What the code block shows below its source; `data-state` is "drawn", "error", or "pending". */
  readonly element: HTMLElement;
  /** Draws `source`, soon after the last of several quick changes. */
  show(source: string): void;
  destroy(): void;
};

const settleMs = 200;
let drawn = 0;

type Scheme = "light" | "dark";

function currentScheme(): Scheme {
  const pinned = document.documentElement.dataset.scheme;
  if (pinned === "light" || pinned === "dark") return pinned;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches === true ? "dark" : "light";
}

type Drawing = { svg: string; width: number; height: number };

// Mermaid draws in the background, with no DOM, and a syntax error rejects with its reason.
async function drawing(source: string, scheme: Scheme): Promise<Drawing> {
  const { default: mermaid } = await import("mermaid");
  drawn += 1;
  const { svg, width, height } = await mermaid.render(`mermaid-diagram-${drawn}`, source, {
    config: {
      // Label widths come from Mermaid's font tables rather than a canvas, so every Device draws the same diagram.
      deterministic: true,
      // Colors are written out rather than read from CSS variables in an inline style.
      output: { cssVariables: false },
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: scheme === "dark" ? "dark" : "default",
    },
  });
  // The policy refuses an inline style even in the document DOMPurify parses, so they go first; all that is left is the
  // root's maximum width, which the picture's own size replaces. Mermaid escapes every quote and bracket in its text,
  // so only real attributes and elements match.
  const unstyled = svg.replace(/ style="[^"]*"/g, "").replace(/<style>[^<]*<\/style>/g, "");
  // Parsed as HTML so SVG's camel-cased names survive, then written back as XML, which an SVG picture must be.
  const sanitized = DOMPurify.sanitize(unstyled, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["foreignObject", "script", "iframe", "style"],
    FORBID_ATTR: ["style"],
    RETURN_DOM: true,
  });
  const root = sanitized?.querySelector("svg") ?? null;
  if (root === null) throw new Error("Mermaid drew nothing.");
  return { svg: new XMLSerializer().serializeToString(root), width, height };
}

/** A preview that draws nothing until `show` gives it a source. */
export function mermaidPreview(): MermaidPreview {
  const element = document.createElement("div");
  element.className = "mermaid-preview";
  element.contentEditable = "false";
  element.dataset.state = "pending";
  const picture = document.createElement("img");
  picture.className = "mermaid-diagram";
  picture.alt = "Mermaid diagram";
  picture.hidden = true;
  const problem = document.createElement("p");
  problem.className = "mermaid-error";
  problem.hidden = true;
  element.append(picture, problem);

  let source: string | undefined;
  let scheme = currentScheme();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Only the newest drawing shows, whatever order Mermaid finishes them in.
  let latest = 0;
  let destroyed = false;

  const draw = async () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (destroyed || source === undefined) return;
    const asked = ++latest;
    try {
      const { svg, width, height } = await drawing(source, scheme);
      if (asked !== latest || destroyed) return;
      picture.width = Math.ceil(width);
      picture.height = Math.ceil(height);
      picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      picture.hidden = false;
      problem.hidden = true;
      element.dataset.state = "drawn";
    } catch (error) {
      if (asked !== latest || destroyed) return;
      picture.hidden = true;
      picture.removeAttribute("src");
      picture.removeAttribute("width");
      picture.removeAttribute("height");
      problem.textContent = `Diagram error: ${firstLine(error)}`;
      problem.hidden = false;
      element.dataset.state = "error";
    }
  };
  const drawSoon = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void draw(), settleMs);
  };

  const followScheme = () => {
    const next = currentScheme();
    if (next === scheme) return;
    scheme = next;
    void draw();
  };
  const schemeChoice = new MutationObserver(followScheme);
  schemeChoice.observe(document.documentElement, { attributes: true, attributeFilter: ["data-scheme"] });
  const systemScheme = window.matchMedia?.("(prefers-color-scheme: dark)");
  systemScheme?.addEventListener("change", followScheme);

  return {
    element,
    show(next) {
      if (next === source) return;
      const first = source === undefined;
      source = next;
      // Invalidate any in-flight render immediately so an older result cannot land during the debounce window.
      latest += 1;
      if (first) void draw();
      else drawSoon();
    },
    destroy() {
      destroyed = true;
      if (timer !== undefined) clearTimeout(timer);
      schemeChoice.disconnect();
      systemScheme?.removeEventListener("change", followScheme);
    },
  };
}

function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n", 1)[0] ?? message;
}

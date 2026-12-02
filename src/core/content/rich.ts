/**
 * What the app can show of model-written text, said once: the block every prompt
 * carries ("what you can use"), the repairs that make a reply fit that
 * (raw HTML and images taken out, an unclosed code fence closed), and what a
 * Mermaid diagram may be (a few kinds, bounded in size, no click handlers).
 *
 * Hides: the list of diagram kinds, the size limits, the shape of a fence (every
 * module that must step around code asks `pieces`), and how a diagram's source
 * is cleaned. The renderer (`src/ui/content/prose`) and every
 * validator ask here, so what the prompt promises, what a reply is held to and
 * what is drawn cannot drift apart.
 *
 * What a caller may rely on: nothing here throws. `repairMarkdown` leaves code
 * (fenced or inline) and `$` maths untouched and only takes out what the
 * renderer would show as noise or must not show (tags, comments, images).
 * `diagramProblem` is null for a diagram that may be drawn.
 */

/**
 * The diagram kinds that are drawn, each by the word a diagram starts with. Each is checked to render in the app's
 * tests.
 */
export const DIAGRAM_KINDS = [
  "flowchart",
  "graph",
  "sequenceDiagram",
  "stateDiagram-v2",
  "stateDiagram",
  "classDiagram",
  "xychart-beta",
  "pie",
  "timeline",
  "mindmap",
  "quadrantChart",
] as const;
/** A diagram larger than this is not drawn (a card is short; a diagram is a sketch). */
export const MAX_DIAGRAM_CHARS = 1500;
const MAX_DIAGRAM_LINES = 40;

/** What every prompt that writes text for the learner is told the app can show. */
export const CAPABILITIES =
  `What the app can show in any text you write (it is read as Markdown, never as HTML):\n` +
  `- Paragraphs, **bold**, *italic*, \`inline code\`, "- " and "1. " lists, "> " quotes, and tables (a header ` +
  `row, a "| --- |" row, then rows).\n` +
  `- Maths in LaTeX: $x^2 + y^2$ inline, and $$ ... $$ on lines of its own for a displayed formula. Use it for ` +
  `real formulas, not for prices or plain numbers. Write chemistry with \\ce inside it: $\\ce{2H2 + O2 -> ` +
  `2H2O}$, $\\ce{SO4^2-}$, and \\pu for a quantity with its unit: $\\pu{1.5 mol/L}$.\n` +
  `- Code in a fence with its language: \`\`\`python ... \`\`\`.\n` +
  `- Diagrams in a \`\`\`mermaid fence: flowchart (start with "flowchart LR"), sequenceDiagram, ` +
  `stateDiagram-v2, classDiagram, and these four, each only when it fits: xychart-beta for numbers across ` +
  `categories (bar or line), pie for the parts of one whole (sparingly), timeline (start with "timeline TD") ` +
  `for events over time, mindmap for an overview of one topic, quadrantChart for a 2x2 of trade-offs. No other ` +
  `kind is drawn. Lay flowcharts out left to right ("flowchart LR", or "direction LR" in a state diagram) so ` +
  `they stay short, and keep a diagram to about ten nodes or items with short labels, plain text only (no ` +
  `HTML, no click, no links, no styling directives, no icons). A diagram helps when the idea is a process, an ` +
  `architecture, a state machine, a sequence of messages, or data; it does not help for a definition, a list ` +
  `or a comparison, which are better as words or a table. Use at most one diagram in a card, and only when it ` +
  `teaches more than a sentence would.\n` +
  `- Not shown: raw HTML, images, links that open anything (do not write links), footnotes.\n` +
  `Keep it short: a card is read in a minute. Use these only where they teach better than plain sentences.`;

/** A fenced block's opening line: its fence and what follows (the info string). */
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;

/**
 * One piece of a text: ordinary lines, or a fenced block (opening line to closing line, or to the end if never closed).
 */
export interface Piece {
  readonly code: boolean;
  readonly lines: string[];
  /** The block's language (the first word of its info string), lower case; "" for none or for text. */
  readonly lang: string;
  readonly closed: boolean;
}

/**
 * `text` cut into its pieces, in order; joined back with "\n" they are `text`.
 * A fence closes only on a bare line of the same character, at least as long.
 */
export function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  let open: { fence: string; lang: string; lines: string[] } | null = null;
  for (const line of text.split("\n")) {
    if (open) {
      open.lines.push(line);
      const [, run] = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line) ?? [];
      if (run !== undefined && run[0] === open.fence[0] && run.length >= open.fence.length) {
        out.push({ code: true, lines: open.lines, lang: open.lang, closed: true });
        open = null;
      }
      continue;
    }
    const [, fence, info] = FENCE.exec(line) ?? [];
    if (fence !== undefined && info !== undefined) {
      open = { fence, lang: info.toLowerCase(), lines: [line] };
      continue;
    }
    const last = out[out.length - 1];
    if (last && !last.code) last.lines.push(line);
    else out.push({ code: false, lines: [line], lang: "", closed: true });
  }
  if (open) out.push({ code: true, lines: open.lines, lang: open.lang, closed: false });
  return out;
}

/**
 * `text` with `fn` applied to what is not code: not to fenced blocks, inline code or `$…$` maths, which are set aside
 * and put back.
 */
function outsideCode(text: string, fn: (plain: string) => string): string {
  return pieces(text)
    .map((p) => {
      if (p.code) return p.lines.join("\n");
      const kept: string[] = [];
      const hold = (s: string) => `\uE000${kept.push(s) - 1}\uE000`;
      const masked = p.lines
        .join("\n")
        .replace(/(`+)[^`]*?\1|\$\$[\s\S]*?\$\$|\$[^\s$](?:[^$\n]*[^\s$])?\$(?!\d)/g, hold);
      return fn(masked).replace(/\uE000(\d+)\uE000/g, (_, i: string) => kept[Number(i)] ?? "");
    })
    .join("\n");
}

const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
/**
 * Tags of real HTML elements only: `a<b and c>d` and `Vector<int>` are the learner's text, not markup (the renderer
 * shows any tag as text anyway).
 */
const HTML_ELEMENTS =
  "script style iframe object embed link meta base form input button textarea select svg math img video audio " +
  "source canvas a div span p b i u em strong code pre br hr h1 h2 h3 h4 h5 h6 ul ol li table thead tbody tfoot " +
  "tr td th font center details summary";
const TAG = new RegExp(`</?(?:${HTML_ELEMENTS.split(" ").join("|")})(?:\\s[^<>=]*=[^<>]*)?/?>`, "gi");
const IMAGE = /!\[([^\]\n]*)\]\([^)\n]*\)/g;

/**
 * The reply as the renderer can show it: tags and comments taken out (the text
 * between them stays), an image replaced by its description, and a code fence
 * that was never closed closed at the end, so the rest of the card is not
 * swallowed into one block.
 */
export function repairMarkdown(text: string): string {
  const parts = pieces(text);
  const closed = parts
    .map((p) => {
      const [opening = ""] = p.lines;
      return p.code && !p.closed
        ? [...p.lines, opening.trim().replace(/^(`{3,}|~{3,}).*$/, "$1")].join("\n")
        : p.lines.join("\n");
    })
    .join("\n");
  return outsideCode(closed, (plain) => plain.replace(COMMENT, "").replace(TAG, "").replace(IMAGE, "$1"));
}

/** The Mermaid fences of `text`, each source as written (without its fence lines). */
export function diagramsIn(text: string): string[] {
  return pieces(text)
    .filter((p) => p.code && p.lang === "mermaid")
    .map((p) => p.lines.slice(1, p.closed ? -1 : undefined).join("\n"));
}

/** Lines that would act (a click handler, a callback, a link). */
const ACTIVE_LINE = /^\s*(click|callback|link|links|href|call)\b/i;

/**
 * A diagram's source with whatever could act removed: mind map icons, init directives and comments (from `%%` to the
 * end of its line, wherever it sits, closed or not), click handlers, callbacks and links.
 */
export function cleanDiagram(source: string): string {
  return source
    .replace(/%%\{[\s\S]*?\}%%/g, "")
    .split("\n")
    .map((l) => l.replace(/%%.*$/, "").replace(/::icon\([^)]*\)/gi, ""))
    .filter((l) => !ACTIVE_LINE.test(l))
    .join("\n")
    .trim();
}

/** The first word of a diagram's source (its kind), "" for none. */
export function diagramKind(source: string): string {
  return /^\s*([A-Za-z][\w-]*)/.exec(cleanDiagram(source))?.[1] ?? "";
}

/** Why a diagram is not drawn (a sentence for a person), or null if it is. */
export function diagramProblem(source: string): string | null {
  const clean = cleanDiagram(source);
  if (clean === "") return "The diagram is empty.";
  // Front matter and init directives are configuration, which a diagram does not get to set.
  if (source.trimStart().startsWith("---") || source.includes("%%{"))
    return "A diagram may not set its own configuration.";
  if (!DIAGRAM_KINDS.some((k) => k === diagramKind(clean))) return "This kind of diagram is not drawn.";
  if (source.length > MAX_DIAGRAM_CHARS || source.split("\n").length > MAX_DIAGRAM_LINES)
    return "The diagram is too large to draw.";
  return null;
}

/**
 * Why a reply cannot be shown because of its diagrams: only a diagram too large is refused (any other fault falls back
 * to the diagram's source on the page).
 */
export function oversizedDiagram(text: string): string | null {
  return diagramsIn(text).some((d) => d.length > MAX_DIAGRAM_CHARS || d.split("\n").length > MAX_DIAGRAM_LINES)
    ? "a diagram is too large to draw"
    : null;
}

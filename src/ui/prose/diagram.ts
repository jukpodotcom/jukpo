/**
 * Drawing a Mermaid diagram as a safe SVG string, in the app's colours.
 *
 * Hides: that Mermaid is a large chunk fetched on the first diagram, its configuration
 * (strict security level, no HTML labels, no click handlers, no error pictures of its own),
 * how the Graphite or Paper tokens become its theme, that its renders are taken one at a time
 * (it keeps global state), a time limit, and the sanitising of what it produces (`svg.ts`).
 *
 * What a caller may rely on: `drawDiagram` resolves with an SVG string that is safe to put
 * in the page, or rejects (for a source that is not drawn, does not parse, takes too long,
 * or yields nothing) and the caller shows the source instead. It puts nothing in the page (Mermaid
 * measures in a temporary element of its own in the body, which it removes).
 */
import { cleanDiagram, diagramProblem } from "../../core";
import { DIAGRAM_ID, sanitizeSvg } from "./svg";

const TIME_LIMIT_MS = 8000;
/** Set when a render took too long: Mermaid may be stuck, so no more diagrams are drawn this session (their source shows). */
let stuck = false;

/** The current value of one of the app's colour tokens (a theme sets them on the root). */
const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

/** Mermaid's theme variables from the tokens of the theme that is on now. */
function themeVariables(): Record<string, string> {
  const ink = token("ink");
  const soft = token("soft");
  const card = token("card");
  const recessed = token("recessed");
  const edge = token("edge");
  const line = token("line");
  return {
    darkMode: String(document.documentElement.dataset["theme"] === "dark"),
    background: card,
    fontFamily: token("font-sans") || "sans-serif",
    fontSize: "13px",
    primaryColor: recessed,
    primaryTextColor: ink,
    primaryBorderColor: edge,
    secondaryColor: card,
    secondaryTextColor: ink,
    secondaryBorderColor: edge,
    tertiaryColor: card,
    tertiaryTextColor: ink,
    tertiaryBorderColor: line,
    lineColor: soft,
    textColor: ink,
    mainBkg: recessed,
    nodeBorder: edge,
    nodeTextColor: ink,
    clusterBkg: card,
    clusterBorder: line,
    edgeLabelBackground: card,
    titleColor: ink,
    actorBkg: recessed,
    actorBorder: edge,
    actorTextColor: ink,
    actorLineColor: soft,
    signalColor: soft,
    signalTextColor: ink,
    labelBoxBkgColor: recessed,
    labelBoxBorderColor: edge,
    labelTextColor: ink,
    loopTextColor: ink,
    noteBkgColor: card,
    noteBorderColor: edge,
    noteTextColor: ink,
    activationBkgColor: line,
    activationBorderColor: edge,
    sequenceNumberColor: card,
    transitionColor: soft,
    stateBkg: recessed,
    stateLabelColor: ink,
    labelColor: ink,
    compositeBackground: card,
    compositeBorder: line,
    compositeTitleBackground: recessed,
    altBackground: card,
    specialStateColor: soft,
    classText: ink,
  };
}

type Mermaid = typeof import("mermaid").default;
let mermaid: Promise<Mermaid> | null = null;
const loadMermaid = (): Promise<Mermaid> => (mermaid ??= import("mermaid").then((m) => m.default));

let turn: Promise<unknown> = Promise.resolve();
let serial = 0;

async function draw(source: string): Promise<string> {
  const m = await loadMermaid();
  // Each render says everything it needs: Mermaid keeps its configuration between renders.
  m.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    themeVariables: themeVariables(),
    suppressErrorRendering: true,
    htmlLabels: false,
    flowchart: { htmlLabels: false, useMaxWidth: true, minNodeWidth: 0, nodeSpacing: 30, rankSpacing: 30 },
    sequence: { useMaxWidth: true },
    state: { useMaxWidth: true },
    class: { htmlLabels: false, useMaxWidth: true },
    maxTextSize: 5000,
    maxEdges: 100,
    // What a diagram's own directives may not change.
    secure: ["secure", "securityLevel", "startOnLoad", "maxTextSize", "suppressErrorRendering", "maxEdges", "htmlLabels", "flowchart", "class", "sequence", "state", "themeCSS", "themeVariables", "fontFamily", "look", "layout", "theme", "dompurifyConfig"],
  });
  const clean = cleanDiagram(source);
  await m.parse(clean);
  const { svg } = await m.render(`${DIAGRAM_ID}${++serial}`, clean);
  const safe = sanitizeSvg(svg);
  if (safe === "") throw new Error("empty");
  return safe;
}

/** The diagram as a safe SVG string, in the colours the page has now. */
export function drawDiagram(source: string): Promise<string> {
  const problem = diagramProblem(source);
  if (problem !== null) return Promise.reject(new Error(problem));
  // The limit runs from when this diagram's turn comes, not from when it asked.
  const run = turn.then(
    () =>
      new Promise<string>((done, no) => {
        if (stuck) return no(new Error("Diagrams are not drawn now."));
        const timer = setTimeout(() => {
          stuck = true;
          no(new Error("too slow"));
        }, TIME_LIMIT_MS);
        draw(source).then(done, no).finally(() => clearTimeout(timer));
      }),
  );
  turn = run.catch(() => undefined);
  return run;
}

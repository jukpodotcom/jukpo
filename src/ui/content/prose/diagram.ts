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
import { cleanDiagram, diagramProblem } from "../../../core";
import { DIAGRAM_ID, sanitizeSvg } from "./svg";

const TIME_LIMIT_MS = 8000;
/**
 * Set when a render took too long: Mermaid may be stuck, so no more diagrams are drawn this session (their source
 * shows).
 */
let stuck = false;

/** The current value of one of the app's colour tokens (a theme sets them on the root). */
const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

/**
 * A CSS colour (an `oklch(…)` of the hue ring included) as `#rrggbb`: Mermaid's theme works on hex and rgb colours and
 * fails on others. Drawn on a one-pixel canvas, so the browser does the conversion.
 */
function hex(css: string): string {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!ctx) return css;
  ctx.fillStyle = "#000";
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((v) => (v ?? 0).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The colours of a chart's series, slices and sections: the app's accents, then hues of the Space ring at the theme's
 * lightness and chroma, so they read on Graphite and Paper alike.
 */
function series(): string[] {
  const accents = ["sage", "peach", "amber"].map((n) => hex(token(n)));
  const ring = [215, 275, 335, 175, 25, 120, 245, 305].map((deg) =>
    hex(`oklch(${token("hue-l")} ${token("hue-c")} ${deg})`),
  );
  return [...accents, ...ring];
}

/** Mermaid's theme variables from the tokens of the theme that is on now. */
function themeVariables(): Record<string, unknown> {
  const ink = token("ink");
  const soft = token("soft");
  const card = token("card");
  const recessed = token("recessed");
  const edge = token("edge");
  const line = token("line");
  const colours = series();
  const onColour = token("primary-ink");
  const nth = (n: number) => colours[n % colours.length] ?? "";
  const scale: Record<string, string> = {};
  for (let i = 0; i < 12; i++) {
    scale[`cScale${i}`] = nth(i);
    scale[`cScaleLabel${i}`] = onColour;
    scale[`pie${i + 1}`] = nth(i);
  }
  return {
    ...scale,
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
    // Pie: slice labels sit on the slice colour.
    pieTitleTextColor: ink,
    pieSectionTextColor: onColour,
    pieLegendTextColor: ink,
    pieStrokeColor: card,
    pieOuterStrokeColor: edge,
    pieOpacity: "1",
    pieTitleTextSize: "14px",
    pieSectionTextSize: "12px",
    pieLegendTextSize: "13px",
    // Quadrant chart: four quiet fills, the points in the first accent.
    quadrant1Fill: recessed,
    quadrant2Fill: card,
    quadrant3Fill: recessed,
    quadrant4Fill: card,
    quadrant1TextFill: ink,
    quadrant2TextFill: ink,
    quadrant3TextFill: ink,
    quadrant4TextFill: ink,
    quadrantPointFill: nth(0),
    quadrantPointTextFill: ink,
    quadrantXAxisTextFill: soft,
    quadrantYAxisTextFill: soft,
    quadrantTitleFill: ink,
    quadrantInternalBorderStrokeFill: line,
    quadrantExternalBorderStrokeFill: edge,
    // XY chart: a series colour each, ink for text and the axes.
    xyChart: {
      backgroundColor: recessed,
      titleColor: ink,
      xAxisLabelColor: soft,
      xAxisTitleColor: ink,
      xAxisTickColor: edge,
      xAxisLineColor: edge,
      yAxisLabelColor: soft,
      yAxisTitleColor: ink,
      yAxisTickColor: edge,
      yAxisLineColor: edge,
      plotColorPalette: colours.join(","),
    },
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
    // The timeline draws its axis and arrowheads in black and its title in a large size, as attributes: these rules,
    // scoped to the diagram by Mermaid, take their place.
    themeCSS:
      `line[stroke="black"] { stroke: ${token("soft")}; } ` +
      `marker path { fill: ${token("soft")}; stroke: ${token("soft")}; } ` +
      `text[font-size="4ex"] { font-size: 14px; }`,
    suppressErrorRendering: true,
    htmlLabels: false,
    flowchart: { htmlLabels: false, useMaxWidth: true, minNodeWidth: 0, nodeSpacing: 30, rankSpacing: 30 },
    sequence: { useMaxWidth: true },
    state: { useMaxWidth: true },
    class: { htmlLabels: false, useMaxWidth: true },
    pie: { useMaxWidth: true },
    timeline: { useMaxWidth: true, leftMargin: 10, padding: 10 },
    mindmap: { useMaxWidth: true },
    quadrantChart: {
      useMaxWidth: true,
      chartWidth: 460,
      chartHeight: 340,
      titleFontSize: 14,
      quadrantLabelFontSize: 12,
      pointLabelFontSize: 12,
      xAxisLabelFontSize: 12,
      yAxisLabelFontSize: 12,
    },
    xyChart: {
      useMaxWidth: true,
      width: 560,
      height: 300,
      titleFontSize: 14,
      xAxis: { labelFontSize: 12, titleFontSize: 12 },
      yAxis: { labelFontSize: 12, titleFontSize: 12 },
    },
    maxTextSize: 5000,
    maxEdges: 100,
    // What a diagram's own directives may not change.
    secure: [
      "secure",
      "securityLevel",
      "startOnLoad",
      "maxTextSize",
      "suppressErrorRendering",
      "maxEdges",
      "htmlLabels",
      "flowchart",
      "class",
      "sequence",
      "state",
      "pie",
      "timeline",
      "mindmap",
      "quadrantChart",
      "xyChart",
      "themeCSS",
      "themeVariables",
      "fontFamily",
      "look",
      "layout",
      "theme",
      "dompurifyConfig",
    ],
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
        draw(source)
          .then(done, no)
          .finally(() => clearTimeout(timer));
      }),
  );
  turn = run.catch(() => undefined);
  return run;
}

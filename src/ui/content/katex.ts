/**
 * The content/ folder draws what a model or the learner wrote: prose/ (Markdown,
 * highlights, diagrams; the one renderer of model-written text), code/ (the code
 * box) and the maths both share: KaTeX (this module) and where inline maths ends
 * (math.ts). Each heavy library is a chunk fetched on first use.
 *
 * KaTeX, for the notes editor and for model-written text.
 *
 * Hides: that KaTeX, its styles and its chemistry notation (mhchem: `\ce{…}` and `\pu{…}`) are a chunk fetched on the
 * first formula (the first screen does not carry them), and its options. A caller shows the source until `loadKatex`
 * resolves.
 *
 * What a caller may rely on: `renderMath` never throws and never produces markup that
 * runs anything (KaTeX is told not to trust its input, and to ignore what it does not know).
 */

/** A formula longer than this is shown as its source: no card needs more, and a long one could be slow to lay out. */
export const MAX_TEX = 2000;

type Katex = typeof import("katex").default;
let katex: Promise<Katex> | null = null;
/**
 * KaTeX with mhchem registered (it is a macro table, no code is run from a formula) and its styles, fetched once, on
 * the first formula.
 */
export const loadKatex = (): Promise<Katex> =>
  (katex ??= Promise.all([import("katex"), import("katex/contrib/mhchem"), import("katex/dist/katex.min.css")]).then(
    ([k]) => k.default,
  ));

/** How every formula is drawn: untrusted, with the limits, whatever it holds (`\ce` and `\pu` included). */
export const OPTIONS = {
  throwOnError: false,
  output: "htmlAndMathml",
  trust: false,
  strict: "ignore",
  maxExpand: 500,
  maxSize: 20,
} as const;

/** Draws `tex` into `el` (its text if it cannot be drawn). */
export function renderMath(k: Katex, tex: string, el: HTMLElement, display: boolean): void {
  if (tex.length > MAX_TEX) {
    el.textContent = tex;
    return;
  }
  k.render(tex, el, { ...OPTIONS, displayMode: display });
}

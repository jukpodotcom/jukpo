/**
 * KaTeX, for the notes editor and for model-written text. KaTeX, its styles and its chemistry notation (mhchem) are a
 * chunk fetched on the first formula, so the first screen does not carry them; a caller shows the source until
 * `loadKatex` resolves. The content/ folder also holds prose/, code/ and where inline maths ends (math.ts).
 *
 * Callers may rely on `renderMath` never throwing and never producing markup that runs anything (KaTeX is told not to
 * trust its input).
 */

/** A formula longer than this is shown as its source: no card needs more, and a long one could be slow to lay out. */
export const MAX_TEX = 2000;

type Katex = typeof import("katex").default;
let katex: Promise<Katex> | null = null;
/** KaTeX with mhchem registered (a macro table: no code runs from a formula) and its styles, fetched once. */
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

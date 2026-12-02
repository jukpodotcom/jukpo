/**
 * Model-written text as the page shows it: Markdown (paragraphs, headings made small,
 * lists, quotes, tables, code with highlighting), maths, and Mermaid diagrams.
 * The one renderer for lessons, questions, feedback, the tutor and the big picture.
 *
 * Hides: that the text is parsed to a tree (`parse.ts`) and drawn from it by React, never
 * as HTML, so a reply cannot put anything on the page that the learner did not see as
 * text; that maths, highlighting and diagrams are chunks fetched when first needed (the
 * source shows meanwhile, and stays if drawing fails).
 *
 * Highlights (`marks`): the learner's highlighted passages are marked where they sit in
 * running text: paragraphs, list items, quotes, headings, table cells and inline code, across
 * bold words and from one paragraph into the next (`spans.ts` finds them). They are not marked
 * in code blocks, maths or diagrams (those are drawn, not text). Each marked piece carries its
 * highlight's id (`content/selection.ts` says how), so pressing it can offer that highlight;
 * one with words beside it has a small sign after it. `missingMarks` says which highlights
 * the text cannot show, so the caller can show them another way. The leaves highlights are
 * placed in are the ones a selection's place is read from: the text gives them to
 * `content/selection.ts` (`readingOrder`) and marks each text leaf it draws (`leafAt`).
 */
import { StickyNote } from "lucide-react";
import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useAsync } from "../../app/useAsync";
import { MAX_TEX, loadKatex, renderMath } from "../katex";
import type { HighlightPlace } from "../../../core";
import { highlightPiece, leafAt, readingOrder } from "../selection";
import { UNMATCHED, placeQuotes, type Piece } from "./spans";
import { parse, type Block, type Inline } from "./parse";
import { cx } from "../../components/cx";

/**
 * A highlight as the text draws it: its id, the words kept, which appearance of them it is (none: the first), and
 * whether words are written beside it.
 */
export interface ProseMark {
  readonly id: string;
  readonly quote: string;
  readonly place?: HighlightPlace;
  readonly noted: boolean;
}

/**
 * How the highlights fall in one text: its leaves, which leaf each text node is, and each leaf's marked pieces. Null
 * for a line, which is never highlighted.
 */
type Drawing = {
  readonly leaves: readonly string[];
  readonly at: ReadonlyMap<Inline, number>;
  readonly pieces: readonly (readonly Piece[])[];
  readonly noted: ReadonlySet<string>;
} | null;

/**
 * The text's leaves in reading order (each text and inline code node), a space for each break between blocks, and a
 * stand-in for each formula.
 */
function leavesOf(tree: readonly Block[]): { leaves: string[]; at: Map<Inline, number> } {
  const leaves: string[] = [];
  const at = new Map<Inline, number>();
  const runs = (nodes: readonly Inline[]) => {
    for (const n of nodes) {
      if (n.t === "text" || n.t === "code") {
        at.set(n, leaves.length);
        leaves.push(n.v);
      } else if (n.t === "math") leaves.push(UNMATCHED);
      else if (n.t === "br") leaves.push("\n");
      else runs(n.c);
    }
  };
  const walk = (list: readonly Block[]) => {
    for (const b of list) {
      leaves.push("\n");
      if (b.t === "p" || b.t === "h") runs(b.c);
      else if (b.t === "ul" || b.t === "ol") b.items.forEach(walk);
      else if (b.t === "quote" || b.t === "key") walk(b.c);
      else if (b.t === "table")
        for (const row of [b.head, ...b.rows])
          for (const cell of row) {
            leaves.push("\n");
            runs(cell);
          }
      else if (b.t === "diagram") {
        leaves.push(UNMATCHED);
        if (b.caption) runs(b.caption);
      } else leaves.push(UNMATCHED);
    }
  };
  walk(tree);
  return { leaves, at };
}

function drawing(
  tree: readonly Block[],
  marks: readonly ProseMark[],
): { drawing: NonNullable<Drawing>; missing: string[] } {
  const { leaves, at } = leavesOf(tree);
  const { pieces, missing } = placeQuotes(leaves, marks);
  return { drawing: { leaves, at, pieces, noted: new Set(marks.filter((m) => m.noted).map((m) => m.id)) }, missing };
}

/** Which of `marks` the text cannot show (not found in its running text, or the same words as another). */
export function missingMarks(text: string, marks: readonly ProseMark[]): string[] {
  return drawing(parse(text), marks).missing;
}

/** A leaf's text with its marked pieces drawn as marks. */
function marked(node: Inline, text: string, d: Drawing, key: string): ReactNode {
  const leaf = d?.at.get(node);
  if (d === null || leaf === undefined) return text;
  const pieces = d.pieces[leaf] ?? [];
  if (pieces.length === 0) return text;
  const out: ReactNode[] = [];
  let last = 0;
  for (const { from, to, id, first, last: end } of pieces) {
    if (from > last) out.push(text.slice(last, from));
    const noted = d.noted.has(id);
    out.push(
      // One highlight in several pieces reads as one: only its ends are rounded.
      <mark
        key={`${key}-${from}`}
        data-testid="highlight"
        {...highlightPiece(id, first, noted)}
        className={cx(
          "cursor-pointer bg-amber/25 text-ink hover:bg-amber/40 focus-visible:outline-2",
          "focus-visible:outline-ring data-[active]:bg-amber/45",
          first && "rounded-l-chip",
          end && "rounded-r-chip",
        )}
      >
        {text.slice(from, to)}
      </mark>,
    );
    // Words beside it: a small sign after its last piece, which offers the highlight too.
    if (end && noted)
      out.push(
        <span
          key={`${key}-${from}-n`}
          data-testid="note-sign"
          {...highlightPiece(id, false, false)}
          aria-hidden
          className="mx-0.5 inline-flex cursor-pointer align-super text-amber"
        >
          <StickyNote className="size-3" />
        </span>,
      );
    last = to;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function inline(nodes: readonly Inline[], d: Drawing, key: string): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}.${i}`;
    const leaf = d?.at.get(n);
    const leafProps = leaf === undefined ? {} : leafAt(leaf);
    switch (n.t) {
      case "text":
        return d ? (
          <span key={k} {...leafProps}>
            {marked(n, n.v, d, k)}
          </span>
        ) : (
          <Fragment key={k}>{n.v}</Fragment>
        );
      case "code":
        return (
          <code key={k} {...leafProps} className="rounded-chip bg-hover px-1 font-mono text-small">
            {marked(n, n.v, d, k)}
          </code>
        );
      case "math":
        return <Maths key={k} tex={n.tex} display={false} />;
      case "br":
        return <br key={k} />;
      case "strong":
        return <strong key={k}>{inline(n.c, d, k)}</strong>;
      case "em":
        return <em key={k}>{inline(n.c, d, k)}</em>;
      case "del":
        return (
          <del key={k} className="text-soft">
            {inline(n.c, d, k)}
          </del>
        );
    }
  });
}

/** A formula: its source until KaTeX arrives, then drawn; its source if KaTeX cannot draw it. */
function Maths({ tex, display }: { tex: string; display: boolean }) {
  const el = useRef<HTMLSpanElement>(null);
  // The drawing belongs to the source it was drawn from: a changed formula shows its own source until it is drawn.
  const [drawnTex, setDrawnTex] = useState<string | null>(null);
  const drawn = drawnTex === tex;
  const tooLong = tex.length > MAX_TEX;
  const [katex] = useAsync(() => (tooLong ? Promise.resolve(null) : loadKatex()), [tooLong]);
  useEffect(() => {
    if (!katex || tooLong || !el.current) return;
    renderMath(katex, tex, el.current, display);
    setDrawnTex(tex);
  }, [katex, tooLong, tex, display]);
  // KaTeX writes into `el`, which React never gives children, so what it draws and what React keeps do not meet. It is
  // made anew for each source, so an old drawing cannot outlive its formula.
  return (
    <span
      data-testid={display ? "math-block" : "math"}
      data-drawn={drawn}
      data-tex={tex}
      className={display ? "block overflow-x-auto py-1 text-center" : "inline-block max-w-full align-middle"}
    >
      {!drawn && <span className="font-mono text-small text-soft">{display ? tex : `$${tex}$`}</span>}
      <span key={tex} ref={el} className={drawn ? undefined : "hidden"} />
    </span>
  );
}

/** A code block: plain at once, coloured when its language's highlighter arrives. */
function Code({ lang, code }: { lang: string; code: string }) {
  const runs = useAsync(() => import("./highlight").then((h) => h.highlight(code, lang)), [], {
    key: `${lang}\n${code}`,
  })[0];
  return (
    <pre
      data-testid="code-block"
      data-lang={lang}
      tabIndex={0}
      aria-label={lang === "" ? "Code" : `Code, ${lang}`}
      className="overflow-x-auto rounded-row border border-line bg-recessed p-3 font-mono text-small leading-[1.5]"
    >
      <code>
        {runs
          ? runs.map((r, i) =>
              r.cls === "" ? (
                r.text
              ) : (
                <span key={i} className={r.cls}>
                  {r.text}
                </span>
              ),
            )
          : code}
      </code>
    </pre>
  );
}

/**
 * A diagram: drawn when Mermaid arrives and the source is good; otherwise its source, with a quiet word. Its caption
 * (what to notice) sits under it, small and muted, whichever is shown.
 */
function Diagram({ source, caption }: { source: string; caption?: ReactNode }) {
  const under = caption ? (
    <figcaption data-testid="diagram-caption" className="text-small text-faint">
      {caption}
    </figcaption>
  ) : null;
  return (
    <figure className="flex flex-col gap-1.5">
      <Drawn source={source} />
      {under}
    </figure>
  );
}

function Drawn({ source }: { source: string }) {
  // A picture is shown only for the source it was drawn for: a new source shows loading, never the last one's picture;
  // a new theme redraws behind the one shown.
  const theme = useTheme();
  const [state] = useAsync<{ svg: string } | "failed">(
    () =>
      import("./diagram")
        .then((d) => d.drawDiagram(source))
        .then(
          (svg) => ({ svg }),
          () => "failed",
        ),
    [theme],
    { key: source },
  );
  if (state === "failed") {
    return (
      <div data-testid="diagram-failed" className="flex flex-col gap-1.5">
        <Code lang="mermaid" code={source} />
        <p className="text-small text-faint">This diagram couldn't be drawn.</p>
      </div>
    );
  }
  if (state === null)
    return <div data-testid="diagram-loading" aria-busy className="h-16 rounded-row border border-line bg-recessed" />;
  return (
    <div
      data-testid="diagram"
      role="img"
      aria-label={`Diagram. ${source}`}
      className={cx(
        "max-h-[28rem] max-w-full overflow-auto rounded-row border border-line bg-recessed p-3 [&_svg]:mx-auto",
        "[&_svg]:h-auto [&_svg]:max-w-full",
      )}
      dangerouslySetInnerHTML={{ __html: state.svg }}
    />
  );
}

/** The theme and text size on now, so a drawn diagram is drawn again when either changes. */
function useTheme(): string {
  return useSyncExternalStore(
    (changed) => {
      const watch = new MutationObserver(changed);
      watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-text"] });
      return () => watch.disconnect();
    },
    () => `${document.documentElement.dataset["theme"]}/${document.documentElement.dataset["text"]}`,
    () => "",
  );
}

function blocks(list: readonly Block[], marks: Drawing, key: string, tight = false): ReactNode[] {
  return list.map((b, i) => {
    const k = `${key}.${i}`;
    switch (b.t) {
      case "p":
        return tight ? <span key={k}>{inline(b.c, marks, k)}</span> : <p key={k}>{inline(b.c, marks, k)}</p>;
      case "h":
        return (
          <h3
            key={k}
            className={
              b.level === 3
                ? "text-heading font-semibold text-ink [&:not(:first-child)]:mt-2"
                : "mt-1 text-body font-semibold text-soft"
            }
          >
            {inline(b.c, marks, k)}
          </h3>
        );
      case "ul":
        return (
          <ul key={k} className="flex list-disc flex-col gap-1 pl-5">
            {b.items.map((it, n) => (
              <li key={n}>{blocks(it, marks, `${k}.${n}`, it.length === 1)}</li>
            ))}
          </ul>
        );
      case "ol":
        return (
          <ol key={k} start={b.start} className="flex list-decimal flex-col gap-1 pl-5">
            {b.items.map((it, n) => (
              <li key={n}>{blocks(it, marks, `${k}.${n}`, it.length === 1)}</li>
            ))}
          </ol>
        );
      case "quote":
        return (
          <blockquote key={k} className="flex flex-col gap-2 border-l-2 border-line pl-3 text-soft">
            {blocks(b.c, marks, k)}
          </blockquote>
        );
      case "table":
        return (
          <div key={k} className="max-w-full overflow-x-auto rounded-row border border-line">
            <table className="w-full border-collapse text-small">
              <thead className="bg-recessed">
                <tr>
                  {b.head.map((c, n) => (
                    <th key={n} scope="col" className="border-b border-line px-2.5 py-1.5 text-left font-semibold">
                      {inline(c, marks, `${k}.h${n}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, n) => (
                  <tr key={n} className="border-t border-line first:border-t-0">
                    {r.map((c, m) => (
                      <td key={m} className="px-2.5 py-1.5 align-top">
                        {inline(c, marks, `${k}.${n}.${m}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "code":
        return <Code key={k} lang={b.lang} code={b.v} />;
      case "diagram":
        return <Diagram key={k} source={b.v} caption={b.caption ? inline(b.caption, marks, `${k}.c`) : undefined} />;
      case "key":
        return (
          <aside
            key={k}
            data-testid="key-idea"
            aria-label="Key idea"
            className="flex flex-col gap-1 rounded-row border border-line bg-recessed px-3.5 py-2.5"
          >
            <span className="text-eyebrow font-semibold uppercase text-faint">Key idea</span>
            <div className="flex flex-col gap-2 text-ink">{blocks(b.c, marks, k)}</div>
          </aside>
        );
      case "mathblock":
        return <Maths key={k} tex={b.tex} display />;
      case "hr":
        return <hr key={k} className="border-line" />;
    }
  });
}

/**
 * `marks` are passages the learner highlighted: shown marked where they sit in running text.
 * `lead` sets the text as an introduction: a size up and quieter (a lesson's opener read through).
 */
export function Prose({
  text,
  marks = NONE,
  lead = false,
}: {
  text: string;
  marks?: readonly ProseMark[];
  lead?: boolean;
}) {
  const tree = parse(text);
  const d = drawing(tree, marks).drawing;
  return (
    <div
      {...readingOrder(d.leaves)}
      className={
        lead
          ? "flex min-w-0 flex-col gap-3 text-title font-normal leading-[1.6] text-soft"
          : "flex min-w-0 flex-col gap-3 text-body leading-[1.6]"
      }
    >
      {blocks(tree, d, "p")}
    </div>
  );
}
const NONE: readonly ProseMark[] = [];

/**
 * One line of model-written text (a question, an option, a tip) as running text inside
 * something that takes only text (a button, a list item): `code`, **bold**, *italic* and $maths$ are drawn;
 * anything that is more than a paragraph is shown as the plain text it was.
 */
export function Line({ text }: { text: string }) {
  const tree = parse(text);
  const [first] = tree;
  const only = tree.length === 1 && first?.t === "p" ? first : null;
  return <>{only ? inline(only.c, null, "l") : text}</>;
}

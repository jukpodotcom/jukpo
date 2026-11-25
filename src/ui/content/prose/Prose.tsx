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
 * plain running text: paragraphs, list items, quotes, headings and table cells. They are
 * not marked in code, maths or diagrams (those are drawn, not text), and a passage that
 * spans markup (a bold word in the middle) is found only in the list below the card.
 */
import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { MAX_TEX, loadKatex, renderMath } from "../katex";
import { markSpans } from "./spans";
import { parse, type Block, type Inline } from "./parse";

/** A plain run with each highlighted passage in it marked. */
function marked(text: string, marks: readonly string[], key: string): ReactNode {
  const spans = markSpans(text, marks);
  if (spans.length === 0) return text;
  const out: ReactNode[] = [];
  let last = 0;
  for (const [from, to] of spans) {
    if (from > last) out.push(text.slice(last, from));
    out.push(<mark key={`${key}-${from}`} data-testid="highlight" className="rounded-chip bg-amber/25 text-ink">{text.slice(from, to)}</mark>);
    last = to;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function inline(nodes: readonly Inline[], marks: readonly string[], key: string): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}.${i}`;
    switch (n.t) {
      case "text": return <Fragment key={k}>{marked(n.v, marks, k)}</Fragment>;
      case "code": return <code key={k} className="rounded-chip bg-hover px-1 font-mono text-small">{n.v}</code>;
      case "math": return <Maths key={k} tex={n.tex} display={false} />;
      case "br": return <br key={k} />;
      case "strong": return <strong key={k}>{inline(n.c, marks, k)}</strong>;
      case "em": return <em key={k}>{inline(n.c, marks, k)}</em>;
      case "del": return <del key={k} className="text-soft">{inline(n.c, marks, k)}</del>;
    }
  });
}

/** A formula: its source until KaTeX arrives, then drawn; its source if KaTeX cannot draw it. */
function Maths({ tex, display }: { tex: string; display: boolean }) {
  const el = useRef<HTMLSpanElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (tex.length > MAX_TEX) return;
    let live = true;
    void loadKatex().then((k) => {
      if (!live || !el.current) return;
      renderMath(k, tex, el.current, display);
      setDrawn(true);
    }, () => undefined);
    return () => { live = false; };
  }, [tex, display]);
  // KaTeX writes into `el`, which React never gives children, so what it draws and what React keeps do not meet.
  return (
    <span data-testid={display ? "math-block" : "math"} data-drawn={drawn} data-tex={tex} className={display ? "block overflow-x-auto py-1 text-center" : "inline-block max-w-full align-middle"}>
      {!drawn && <span className="font-mono text-small text-soft">{display ? tex : `$${tex}$`}</span>}
      <span ref={el} className={drawn ? undefined : "hidden"} />
    </span>
  );
}

/** A code block: plain at once, coloured when its language's highlighter arrives. */
function Code({ lang, code }: { lang: string; code: string }) {
  const key = `${lang}\n${code}`;
  const [done, setDone] = useState<{ key: string; runs: readonly { text: string; cls: string }[] | null } | null>(null);
  useEffect(() => {
    let live = true;
    void import("./highlight").then((h) => h.highlight(code, lang)).then((runs) => { if (live) setDone({ key, runs }); }, () => undefined);
    return () => { live = false; };
  }, [key, code, lang]);
  const runs = done?.key === key ? done.runs : null;
  return (
    <pre data-testid="code-block" data-lang={lang} tabIndex={0} aria-label={lang === "" ? "Code" : `Code, ${lang}`} className="overflow-x-auto rounded-row border border-line bg-recessed p-3 font-mono text-small leading-[1.5]">
      <code>{runs ? runs.map((r, i) => (r.cls === "" ? r.text : <span key={i} className={r.cls}>{r.text}</span>)) : code}</code>
    </pre>
  );
}

/** A diagram: drawn when Mermaid arrives and the source is good; otherwise its source, with a quiet word. Its caption (what to notice) sits under it, small and muted, whichever is shown. */
function Diagram({ source, caption }: { source: string; caption?: ReactNode }) {
  const under = caption ? <figcaption data-testid="diagram-caption" className="text-small text-faint">{caption}</figcaption> : null;
  return (
    <figure className="flex flex-col gap-1.5">
      <Drawn source={source} />
      {under}
    </figure>
  );
}

function Drawn({ source }: { source: string }) {
  // What came back is kept with the source it was drawn for, and shown only for that source: a new source shows loading, never the last one's picture.
  const [done, setDone] = useState<{ source: string; result: { svg: string } | "failed" } | null>(null);
  const theme = useTheme();
  useEffect(() => {
    let live = true;
    void import("./diagram").then((d) => d.drawDiagram(source)).then((svg) => { if (live) setDone({ source, result: { svg } }); }, () => { if (live) setDone({ source, result: "failed" }); });
    return () => { live = false; };
  }, [source, theme]);
  const state = done?.source === source ? done.result : null;
  if (state === "failed") {
    return (
      <div data-testid="diagram-failed" className="flex flex-col gap-1.5">
        <Code lang="mermaid" code={source} />
        <p className="text-small text-faint">This diagram couldn't be drawn.</p>
      </div>
    );
  }
  if (state === null) return <div data-testid="diagram-loading" aria-busy className="h-16 rounded-row border border-line bg-recessed" />;
  return (
    <div data-testid="diagram" role="img" aria-label={`Diagram. ${source}`} className="max-h-[28rem] max-w-full overflow-auto rounded-row border border-line bg-recessed p-3 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: state.svg }} />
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

function blocks(list: readonly Block[], marks: readonly string[], key: string, tight = false): ReactNode[] {
  return list.map((b, i) => {
    const k = `${key}.${i}`;
    switch (b.t) {
      case "p": return tight ? <span key={k}>{inline(b.c, marks, k)}</span> : <p key={k}>{inline(b.c, marks, k)}</p>;
      case "h": return <h3 key={k} className={b.level === 3 ? "text-heading font-semibold text-ink [&:not(:first-child)]:mt-2" : "mt-1 text-body font-semibold text-soft"}>{inline(b.c, marks, k)}</h3>;
      case "ul": return <ul key={k} className="flex list-disc flex-col gap-1 pl-5">{b.items.map((it, n) => <li key={n}>{blocks(it, marks, `${k}.${n}`, it.length === 1)}</li>)}</ul>;
      case "ol": return <ol key={k} start={b.start} className="flex list-decimal flex-col gap-1 pl-5">{b.items.map((it, n) => <li key={n}>{blocks(it, marks, `${k}.${n}`, it.length === 1)}</li>)}</ol>;
      case "quote": return <blockquote key={k} className="flex flex-col gap-2 border-l-2 border-line pl-3 text-soft">{blocks(b.c, marks, k)}</blockquote>;
      case "table":
        return (
          <div key={k} className="max-w-full overflow-x-auto rounded-row border border-line">
            <table className="w-full border-collapse text-small">
              <thead className="bg-recessed"><tr>{b.head.map((c, n) => <th key={n} scope="col" className="border-b border-line px-2.5 py-1.5 text-left font-semibold">{inline(c, marks, `${k}.h${n}`)}</th>)}</tr></thead>
              <tbody>{b.rows.map((r, n) => <tr key={n} className="border-t border-line first:border-t-0">{r.map((c, m) => <td key={m} className="px-2.5 py-1.5 align-top">{inline(c, marks, `${k}.${n}.${m}`)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        );
      case "code": return <Code key={k} lang={b.lang} code={b.v} />;
      case "diagram": return <Diagram key={k} source={b.v} caption={b.caption ? inline(b.caption, marks, `${k}.c`) : undefined} />;
      case "key":
        return (
          <aside key={k} data-testid="key-idea" aria-label="Key idea" className="flex flex-col gap-1 rounded-row border border-line bg-recessed px-3.5 py-2.5">
            <span className="text-eyebrow font-semibold uppercase text-faint">Key idea</span>
            <div className="flex flex-col gap-2 text-ink">{blocks(b.c, marks, k)}</div>
          </aside>
        );
      case "mathblock": return <Maths key={k} tex={b.tex} display />;
      case "hr": return <hr key={k} className="border-line" />;
    }
  });
}

/**
 * `marks` are passages the learner highlighted: shown marked where they sit in plain text.
 * `lead` sets the text as an introduction: a size up and quieter (a lesson's opener read through).
 */
export function Prose({ text, marks = [], lead = false }: { text: string; marks?: readonly string[]; lead?: boolean }) {
  return <div className={lead ? "flex min-w-0 flex-col gap-3 text-title font-normal leading-[1.6] text-soft" : "flex min-w-0 flex-col gap-3 text-body leading-[1.6]"}>{blocks(parse(text), marks, "p")}</div>;
}

/**
 * One line of model-written text (a question, an option, a tip) as running text inside
 * something that takes only text (a button, a list item): `code`, **bold**, *italic* and $maths$ are drawn;
 * anything that is more than a paragraph is shown as the plain text it was.
 */
export function Line({ text, marks = [] }: { text: string; marks?: readonly string[] }) {
  const tree = parse(text);
  const only = tree.length === 1 && tree[0]!.t === "p" ? tree[0] : null;
  return <>{only ? inline(only.c, marks, "l") : text}</>;
}

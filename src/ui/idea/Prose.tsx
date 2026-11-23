/**
 * Lesson text as the page shows it: paragraphs, "## " headings, "> " quotes,
 * "- " lists, **bold**, *italic* and `code`. Nothing else is read as markup
 * and nothing is ever HTML, so a lesson cannot put anything on the page that
 * the learner did not see as text.
 */
import type { ReactNode } from "react";

/** A plain run with each highlighted passage in it marked; a passage that spans markup (a bold word in the middle) is found only in the list below the card. */
function marked(text: string, marks: readonly string[], key: number): ReactNode[] {
  const spans: [number, number][] = [];
  for (const m of marks) {
    const at = text.indexOf(m);
    if (at >= 0 && m !== "") spans.push([at, at + m.length]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const out: ReactNode[] = [];
  let last = 0;
  for (const [from, to] of spans) {
    if (from < last) continue;
    if (from > last) out.push(text.slice(last, from));
    out.push(<mark key={`${key}-${from}`} data-testid="highlight" className="rounded-chip bg-amber/25 text-ink">{text.slice(from, to)}</mark>);
    last = to;
  }
  if (last === 0) return [text];
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function inline(text: string, marks: readonly string[]): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(...marked(text.slice(last, m.index), marks, last));
    const t = m[0];
    if (t.startsWith("**")) out.push(<strong key={m.index}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={m.index} className="rounded-chip bg-hover px-1 font-mono text-small">{t.slice(1, -1)}</code>);
    else out.push(<em key={m.index}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(...marked(text.slice(last), marks, last));
  return out;
}

/** `marks` are passages the learner highlighted: shown marked where they sit in plain text. */
export function Prose({ text, marks = [] }: { text: string; marks?: readonly string[] }) {
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return (
    <div className="flex flex-col gap-3 text-body leading-[1.6]">
      {blocks.map((b, i) => {
        if (b.startsWith("#")) return <h3 key={i} className="mt-1 text-body font-semibold">{inline(b.replace(/^#+\s*/, ""), marks)}</h3>;
        if (b.startsWith(">")) return <blockquote key={i} className="border-l-2 border-line pl-3 text-soft">{inline(b.replace(/^>\s?/gm, ""), marks)}</blockquote>;
        if (/^[-*] /.test(b)) return <ul key={i} className="list-disc pl-5">{b.split("\n").map((l, j) => <li key={j}>{inline(l.replace(/^[-*] /, ""), marks)}</li>)}</ul>;
        return <p key={i}>{inline(b, marks)}</p>;
      })}
    </div>
  );
}

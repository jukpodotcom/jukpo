/**
 * Lesson text as the page shows it: paragraphs, "## " headings, "> " quotes,
 * "- " and "1. " lists (steps a model ran together are set on their own lines first), **bold**, *italic* and `code`. Nothing else is read as markup
 * and nothing is ever HTML, so a lesson cannot put anything on the page that
 * the learner did not see as text.
 */
import type { ReactNode } from "react";
import { listed } from "../../core";
import { markSpans } from "./spans";

/** A plain run with each highlighted passage in it marked; a passage that spans markup (a bold word in the middle) is found only in the list below the card. */
function marked(text: string, marks: readonly string[], key: number): ReactNode[] {
  const spans = markSpans(text, marks);
  const out: ReactNode[] = [];
  let last = 0;
  for (const [from, to] of spans) {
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

const BULLET = /^[-*] /;
const STEP = /^\d+[.)] /;

/** A block's lines as paragraphs and lists: consecutive list lines of one kind make one list, other lines one paragraph. */
function lines(block: string, marks: readonly string[], key: number): ReactNode[] {
  const out: ReactNode[] = [];
  const rows = block.split("\n");
  for (let i = 0; i < rows.length; ) {
    const kind = BULLET.test(rows[i]!) ? BULLET : STEP.test(rows[i]!) ? STEP : null;
    let j = i;
    while (j < rows.length && (kind ? kind.test(rows[j]!) : !BULLET.test(rows[j]!) && !STEP.test(rows[j]!))) j++;
    const run = rows.slice(i, j);
    const k = `${key}-${i}`;
    if (!kind) out.push(<p key={k}>{inline(run.join("\n"), marks)}</p>);
    else {
      const items = run.map((l, n) => <li key={n}>{inline(l.replace(kind, ""), marks)}</li>);
      out.push(kind === BULLET ? <ul key={k} className="list-disc pl-5">{items}</ul> : <ol key={k} className="list-decimal pl-5">{items}</ol>);
    }
    i = j;
  }
  return out;
}

/** `marks` are passages the learner highlighted: shown marked where they sit in plain text. */
export function Prose({ text, marks = [] }: { text: string; marks?: readonly string[] }) {
  const blocks = listed(text).split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return (
    <div className="flex flex-col gap-3 text-body leading-[1.6]">
      {blocks.map((b, i) => {
        if (b.startsWith("#")) return <h3 key={i} className="mt-1 text-body font-semibold">{inline(b.replace(/^#+\s*/, ""), marks)}</h3>;
        if (b.startsWith(">")) return <blockquote key={i} className="border-l-2 border-line pl-3 text-soft">{inline(b.replace(/^>\s?/gm, ""), marks)}</blockquote>;
        return lines(b, marks, i);
      })}
    </div>
  );
}

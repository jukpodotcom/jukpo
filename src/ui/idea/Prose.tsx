/**
 * Lesson text as the page shows it: paragraphs, "## " headings, "> " quotes,
 * "- " lists, **bold**, *italic* and `code`. Nothing else is read as markup
 * and nothing is ever HTML, so a lesson cannot put anything on the page that
 * the learner did not see as text.
 */
import type { ReactNode } from "react";

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**")) out.push(<strong key={m.index}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={m.index} className="rounded-chip bg-hover px-1 font-mono text-small">{t.slice(1, -1)}</code>);
    else out.push(<em key={m.index}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Prose({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return (
    <div className="flex flex-col gap-3 text-body leading-[1.6]">
      {blocks.map((b, i) => {
        if (b.startsWith("#")) return <h3 key={i} className="mt-1 text-body font-semibold">{inline(b.replace(/^#+\s*/, ""))}</h3>;
        if (b.startsWith(">")) return <blockquote key={i} className="border-l-2 border-line pl-3 text-soft">{inline(b.replace(/^>\s?/gm, ""))}</blockquote>;
        if (/^[-*] /.test(b)) return <ul key={i} className="list-disc pl-5">{b.split("\n").map((l, j) => <li key={j}>{inline(l.replace(/^[-*] /, ""))}</li>)}</ul>;
        return <p key={i}>{inline(b)}</p>;
      })}
    </div>
  );
}

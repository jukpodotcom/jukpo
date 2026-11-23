/**
 * Steps and points that a model ran together, set back on their own lines.
 *
 * Responsible for one thing: `listed(text)`, Markdown in, Markdown out, where a
 * line holding an inline sequence "lead-in: 1. a 2. b 3. c" becomes the lead-in
 * line followed by "1. a", "2. b", "3. c" each on its own line (and likewise
 * inline bullets). It is applied when a lesson is written (so new lessons are
 * kept right) and when lesson text is drawn (so lessons already kept are right
 * too), which is why it must be safe to apply twice: its output has nothing
 * left for it to change.
 *
 * Hides: what counts as clearly a list. Numbers must start at 1 and ascend by
 * one, at least two of them, each at the start or after whitespace and followed
 * by a space, so "2.5 litres", "version 2. the" and a lone "1." are prose.
 * Inline bullets (" - ", " • ") need two or more, and for "-" a lead-in ending
 * in a colon (or none), since a spaced dash is often just a dash. Fenced code,
 * `code` spans and $maths$ are never read for markers or changed.
 */

/** `line` with `code` spans and $maths$ blanked to spaces of the same length, so markers inside them are not found. */
const masked = (line: string): string => line.replace(/`[^`]*`|\$[^$]*\$/g, (m) => " ".repeat(m.length));

interface Hit {
  readonly at: number;
  readonly end: number;
}

/** Splits `line` at `hits`: the lead-in, then each item. */
function cut(line: string, hits: readonly Hit[]): { lead: string; items: string[] } {
  const items = hits.map((h, i) => line.slice(h.end, hits[i + 1]?.at ?? line.length).trim());
  return { lead: line.slice(0, hits[0]!.at).trim(), items };
}

function numbered(line: string): string[] | null {
  const hits: Hit[] = [];
  for (const m of masked(line).matchAll(/(^|\s)(\d{1,2})\. (?=\S)/g)) {
    if (Number(m[2]) !== hits.length + 1) continue;
    hits.push({ at: m.index + m[1]!.length, end: m.index + m[0].length });
  }
  if (hits.length < 2) return null;
  const { lead, items } = cut(line, hits);
  if (items.some((i) => i === "")) return null;
  return [...(lead === "" ? [] : [lead]), ...items.map((t, i) => `${i + 1}. ${t}`)];
}

function bulleted(line: string): string[] | null {
  if (/^\s*([-*+•] |\d+[.)] )/.test(line)) return null;
  const hits: Hit[] = [];
  for (const m of masked(line).matchAll(/(^|\s)([-•]) (?=\S)/g)) hits.push({ at: m.index + m[1]!.length, end: m.index + m[0].length });
  const dash = hits.filter((h) => line[h.at] === "-");
  const dots = hits.filter((h) => line[h.at] === "•");
  const used = dots.length >= 2 ? dots : dash.length >= 2 && /(:|^)\s*$/.test(line.slice(0, dash[0]!.at)) ? dash : null;
  if (!used) return null;
  const { lead, items } = cut(line, used);
  if (items.some((i) => i === "")) return null;
  return [...(lead === "" ? [] : [lead]), ...items.map((t) => `- ${t}`)];
}

/** `text` with inline numbered steps and bullets each on their own line; everything else untouched. */
export function listed(text: string): string {
  let fenced = false;
  let maths = false;
  return text
    .split("\n")
    .flatMap((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced;
        return [line];
      }
      // A `$$` block is maths, and a table row is a table's: neither is prose to be set into steps.
      const t = line.trim();
      if (!fenced && t.startsWith("$$") && !t.includes("$$", 2)) {
        maths = !maths;
        return [line];
      }
      if (maths && t.includes("$$")) {
        maths = false;
        return [line];
      }
      if (fenced || maths || t.startsWith("|") || /^( {4}|\t|#|>)/.test(line)) return [line];
      return numbered(line) ?? bulleted(line) ?? [line];
    })
    .join("\n");
}

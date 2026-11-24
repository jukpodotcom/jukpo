/**
 * Model-written text that was set out badly, set out right: steps and points
 * run together put back on their own lines, and one-sentence paragraphs put
 * back together.
 *
 * Responsible for two functions, Markdown in, Markdown out, each applied when
 * lesson text is drawn (so lessons already kept read right too) and so each
 * safe to apply twice: its output has nothing left for it to change.
 * - `listed(text)`: a line holding an inline sequence "lead-in: 1. a 2. b 3. c"
 *   becomes the lead-in line followed by "1. a", "2. b", "3. c" each on its own
 *   line (and likewise inline bullets). Also applied when a lesson is written.
 * - `grouped(text)`: a run of paragraphs of one sentence each, plain prose,
 *   becomes paragraphs of two or three sentences. `paragraphs(text)` is the
 *   reading it rests on, for a check that a reply is not written that way.
 *
 * Hides: what counts as clearly a list. Numbers must start at 1 and ascend by
 * one, at least two of them, each at the start or after whitespace and followed
 * by a space, so "2.5 litres", "version 2. the" and a lone "1." are prose.
 * Inline bullets (" - ", " • ") need two or more, and for "-" a lead-in ending
 * in a colon (or none), since a spaced dash is often just a dash. Fenced code,
 * `code` spans and $maths$ are never read for markers or changed.
 * Also hides what counts as a plain one-sentence paragraph: one line, not a
 * list, heading, quote, table, code, maths or diagram, not wholly bold or
 * italic (a caption, a label), not a lead-in ending in a colon, and with one
 * sentence end, at its end. Anything else is never joined to anything.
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


/** One block of a text (lines between blank lines; a fenced block is one block, blank lines and all), read for `grouped`. */
export interface Paragraph {
  readonly lines: readonly string[];
  /** Plain running prose: one line, none of the things `grouped` must not touch. */
  readonly prose: boolean;
  /** How many sentences a prose block holds (0 for anything else). */
  readonly sentences: number;
}

const SENTENCE_END = /[.!?\u2026]+["'\u201d\u2019)\]*_]*(?=\s|$)/g;

function read(lines: readonly string[]): Paragraph {
  const only = lines.length === 1 ? lines[0]! : null;
  const t = only?.trim() ?? "";
  const plain =
    only !== null &&
    !/^\s/.test(only) &&
    !/^([-*+\u2022] |\d{1,9}[.)] |#|>|\||```|~~~|\$\$)/.test(t) &&
    !/^(\*\*|__|\*|_)[^*_][\s\S]*\1$/.test(t) &&
    !/:\W*$/.test(t);
  if (!plain) return { lines, prose: false, sentences: 0 };
  const sentences = masked(t).match(SENTENCE_END)?.length ?? 0;
  return { lines, prose: true, sentences };
}

/** `text`'s blocks, in order, with the blank lines between them dropped. */
export function paragraphs(text: string): Paragraph[] {
  return blocksOf(text).map((b) => read(b.lines));
}

function blocksOf(text: string): { gap: string; lines: string[] }[] {
  const out: { gap: string; lines: string[] }[] = [];
  let gap = "";
  let open: string | null = null;
  let current: string[] | null = null;
  for (const line of text.split("\n")) {
    if (open === null && line.trim() === "") {
      current = null;
      gap += `${line}\n`;
      continue;
    }
    if (current === null) {
      current = [];
      out.push({ gap, lines: current });
      gap = "";
    }
    current.push(line);
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence && (open === null || (fence[0] === open[0] && fence.length >= open.length && line.trim() === fence))) open = open === null ? fence : null;
  }
  return out;
}

/** A plain paragraph of exactly one sentence, ending where the sentence does. */
const single = (p: Paragraph): boolean => p.prose && p.sentences === 1 && /[.!?\u2026]["'\u201d\u2019)\]*_]*$/.test(p.lines[0]!.trim());

/** The most sentences `grouped` puts in one paragraph. */
const MAX_GROUP = 3;

/** `text` with each run of two or more one-sentence paragraphs joined into paragraphs of two or three (as even as they come); everything else untouched. */
export function grouped(text: string): string {
  const blocks = blocksOf(text);
  const out: { gap: string; line: string }[] = [];
  let changed = false;
  for (let i = 0; i < blocks.length; ) {
    let j = i;
    while (j < blocks.length && single(read(blocks[j]!.lines))) j++;
    const run = j - i;
    if (run < 2) {
      out.push({ gap: blocks[i]!.gap, line: blocks[i]!.lines.join("\n") });
      i++;
      continue;
    }
    changed = true;
    const groups = Math.ceil(run / MAX_GROUP);
    let at = i;
    for (let g = 0; g < groups; g++) {
      const size = Math.ceil((j - at) / (groups - g));
      out.push({ gap: blocks[at]!.gap, line: blocks.slice(at, at + size).map((b) => b.lines[0]!.trim()).join(" ") });
      at += size;
    }
    i = j;
  }
  if (!changed) return text;
  const trailing = /\n\s*$/.exec(text)?.[0] ?? "";
  return out.map((b) => `${b.gap}${b.line}`).join("\n") + (trailing === "" ? "" : trailing);
}

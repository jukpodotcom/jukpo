/**
 * Search: finding, ranking and labelling every Space, area and idea for the
 * window's search (Ctrl/Cmd+K). Pure.
 *
 * Responsible for what is findable (a Space, an area, an idea; never a folder,
 * which is not somewhere to go), what a match is, how matches rank, how a
 * result's line is drawn, and what choosing a result means (`target`).
 *
 * Hides:
 * - A match: every typed word is in the item's name or in its path, ignoring
 *   case and accents. The path is the folder, the Space, and for an idea its
 *   area ("Chemistry › Organic chemistry"), and is shown before the name.
 * - Ranking, per word, lower is better: a name that starts with it, a name
 *   word that does, a name that holds it, then (always below any name match)
 *   a path that holds it. Words add up; an item that lacks a word is out;
 *   ties keep the order given (the sidebar's), so a result list is stable.
 * - Folding: case and accents are removed one character at a time and only
 *   where that keeps the text's length, so a position found in the folded
 *   text is the same position in the text drawn, and bold is never misplaced.
 * - Shortening: the path is cut to fit a line, the middle parts first, then
 *   the first; the name is never cut.
 */
import type { AreaId, IdeaId, SpaceId } from "./ids";
import { folderTitleOf, type Folders } from "./sidebar/folders";
import type { SpaceState } from "./replay";

export const GROUPS = ["Spaces", "Areas", "Ideas"] as const;
export type SearchGroup = (typeof GROUPS)[number];

/** Where choosing a result goes: a Space, and for an area or an idea that one. */
export interface SearchTarget {
  readonly space: SpaceId;
  readonly area?: AreaId;
  readonly idea?: IdeaId;
}

export interface SearchItem {
  readonly key: string;
  readonly group: SearchGroup;
  readonly title: string;
  /** The folder (if any), the Space, and for an idea its area. Empty for a Space in no folder. */
  readonly path: readonly string[];
  readonly target: SearchTarget;
}

/**
 * Everything findable in `spaces` (given in the order the sidebar lists them):
 * all the Spaces, then all the areas, then all the ideas, so each group lists
 * in the sidebar's order. Only live Spaces are findable.
 */
export function searchItems(spaces: readonly SpaceState[], folders: Folders): SearchItem[] {
  const spaceItems: SearchItem[] = [];
  const areaItems: SearchItem[] = [];
  const ideaItems: SearchItem[] = [];
  for (const space of spaces) {
    if (space.status !== "live") continue;
    const folder = folderTitleOf(folders, space.id);
    const path = folder ? [folder, space.title] : [space.title];
    spaceItems.push({ key: `space:${space.id}`, group: "Spaces", title: space.title, path: folder ? [folder] : [], target: { space: space.id } });
    for (const area of space.areas) {
      const real = area.id !== "unsorted";
      if (real) areaItems.push({ key: `area:${area.id}`, group: "Areas", title: area.title, path, target: { space: space.id, area: area.id as AreaId } });
      for (const idea of area.ideas) {
        ideaItems.push({ key: `idea:${idea.id}`, group: "Ideas", title: idea.title, path: real ? [...path, area.title] : path, target: { space: space.id, ...(real ? { area: area.id as AreaId } : {}), idea: idea.id } });
      }
    }
  }
  return [...spaceItems, ...areaItems, ...ideaItems];
}

/** One character without case or accents, if that is still one character (the same length), else lower case, else itself. */
function fold(char: string): string {
  for (const candidate of [char.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(), char.toLowerCase()]) if (candidate.length === char.length) return candidate;
  return char;
}
const folded = (text: string): string => Array.from(text, fold).join("");

/** What was typed, as the words to find: folded. */
export function words(query: string): string[] {
  return folded(query).split(/\s+/).filter(Boolean);
}

/** Whether `word` begins somewhere in `text` that is not the middle of a word: "hash" in "consistent hashing" and in "(hash)". */
function startsAWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]!)) return true;
  return false;
}

/** How well an item matches, lower being better, or null if a word is in neither its name nor its path. No words match everything equally. */
function score(item: SearchItem, typed: readonly string[]): number | null {
  const title = folded(item.title);
  const path = item.path.map(folded);
  let total = 0;
  for (const word of typed) {
    if (title.startsWith(word)) total += 0;
    else if (startsAWord(title, word)) total += 1;
    else if (title.includes(word)) total += 2;
    else if (path.some((part) => part.includes(word))) total += 3;
    else return null;
  }
  return total;
}

export interface Hit {
  readonly item: SearchItem;
  readonly label: Label;
}

export interface Section {
  readonly group: SearchGroup;
  readonly hits: Hit[];
  /** How many more matched than are listed. */
  readonly more: number;
}

/** Results listed per group. */
export const GROUP_CAP = 6;

/** The results for `query`, grouped in the order Spaces, Areas, Ideas; a group with none is left out. With nothing typed, the first items of each group as given. */
export function search(items: readonly SearchItem[], query: string, cap = GROUP_CAP): Section[] {
  const typed = words(query);
  const sections: Section[] = [];
  for (const group of GROUPS) {
    const ranked: { score: number; item: SearchItem }[] = [];
    for (const item of items) {
      if (item.group !== group) continue;
      const s = score(item, typed);
      if (s !== null) ranked.push({ score: s, item });
    }
    ranked.sort((a, b) => a.score - b.score); // stable: equal scores keep the order given
    if (ranked.length === 0) continue;
    sections.push({ group, hits: ranked.slice(0, cap).map(({ item }) => ({ item, label: label(shorten(item.path, item.title, LINE_CHARS), item.title, typed) })), more: Math.max(0, ranked.length - cap) });
  }
  return sections;
}

/** Every hit in the order drawn, which is the order Up and Down walk. */
export const flatten = (sections: readonly Section[]): Hit[] => sections.flatMap((s) => s.hits);

const CRUMB = " › ";

/** The characters one result's line may have before its path is shortened. */
export const LINE_CHARS = 90;

/**
 * `path`'s parts shortened so that the line (the parts, each followed by " › ",
 * and the title) is at most `budget` characters, if it can be. The title is
 * never touched. The middle parts (all but the first) go first, the longest cut
 * down toward two characters ("Pharmaceu…"); if that is not enough they become
 * one "…"; only then is the first part cut.
 */
export function shorten(path: readonly string[], title: string, budget: number): string[] {
  const length = (text: string) => Array.from(text).length;
  const total = (parts: readonly string[]) => parts.reduce((sum, p) => sum + length(p) + length(CRUMB), 0) + length(title);
  const cut = (part: string, to: number) => `${Array.from(part).slice(0, Math.max(to, 2) - 1).join("")}…`;
  const parts = [...path];
  while (total(parts) > budget) {
    const over = total(parts) - budget;
    let longest = -1;
    for (let at = 1; at < parts.length; at++) if (length(parts[at]!) > 2 && (longest === -1 || length(parts[at]!) >= length(parts[longest]!))) longest = at;
    if (longest === -1) break;
    // Cut at least one character, or a part at three characters ("ab…" is still three) could never get shorter.
    parts[longest] = cut(parts[longest]!, length(parts[longest]!) - Math.max(over, 1));
  }
  if (total(parts) > budget && parts.length > 2) parts.splice(1, parts.length - 1, "…");
  if (total(parts) > budget && parts.length > 0 && length(parts[0]!) > 2) parts[0] = cut(parts[0]!, length(parts[0]!) - (total(parts) - budget));
  return parts;
}

/** A result's line as drawn: the path parts and then the title, "Chemistry › Organic chemistry", where it matched, and how much of the start is the (quieter) path. */
export interface Label {
  readonly text: string;
  /** The first `muted` characters of `text` are the path and its separators. */
  readonly muted: number;
  /** Ranges of `text` to draw bold: every match, in the path or the title. */
  readonly bold: readonly (readonly [start: number, end: number])[];
}

/** The line for `path` and `title`, bold where `typed` (see `words`) matches. */
export function label(path: readonly string[], title: string, typed: readonly string[]): Label {
  let text = "";
  const bold: [number, number][] = [];
  for (const part of path) {
    for (const [a, b] of highlights(part, typed)) bold.push([text.length + a, text.length + b]);
    text += part + CRUMB;
  }
  const muted = text.length;
  for (const [a, b] of highlights(title, typed)) bold.push([muted + a, muted + b]);
  return { text: text + title, muted, bold };
}

/** Where any of `typed` occurs in `text`, overlapping or touching ranges joined, in order. */
export function highlights(text: string, typed: readonly string[]): [number, number][] {
  const lower = folded(text);
  const found: [number, number][] = [];
  for (const word of typed) {
    for (let at = word ? lower.indexOf(word) : -1; at !== -1; at = lower.indexOf(word, at + 1)) found.push([at, at + word.length]);
  }
  found.sort((a, b) => a[0] - b[0]);
  const joined: [number, number][] = [];
  for (const range of found) {
    const last = joined[joined.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else joined.push([...range]);
  }
  return joined;
}

/** A label as runs of text, each marked bold or not and quiet (path) or not: what a view maps over. */
export function runs(l: Label): { text: string; bold: boolean; muted: boolean }[] {
  const cuts = new Set([0, l.muted, l.text.length]);
  for (const [a, b] of l.bold) {
    cuts.add(a);
    cuts.add(b);
  }
  const points = [...cuts].filter((p) => p <= l.text.length).sort((a, b) => a - b);
  const out: { text: string; bold: boolean; muted: boolean }[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i]!, points[i + 1]!];
    out.push({ text: l.text.slice(a, b), bold: l.bold.some(([x, y]) => a >= x && b <= y), muted: b <= l.muted });
  }
  return out;
}

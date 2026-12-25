// Pure domain model for Obsidian-style wikilinks, heading anchors, and block IDs (`[[Page]]`, `[[Page|alias]]`,
// `[[Page#Heading]]`, `[[#Heading]]`, `^block-id`, `[[Page#^block-id]]`). Shared by core indexing, version diffs,
// Markdown paste/export, and Desktop/Mobile editors.
import type { BlockJson } from "./note-doc";

/** Target section or Block inside a Page when navigating a wikilink. */
export type NoteAnchor = {
  heading?: string;
  blockId?: string;
};

/** Normalized attributes stored on a `noteMention` node. */
export type WikilinkAttrs = {
  note: string | null;
  alias: string | null;
  heading: string | null;
  blockId: string | null;
};

/** Parsed interior of an Obsidian `[[...]]` wikilink before resolving `target` to a Page UUID. */
export type ParsedWikilink = {
  target: string | null;
  alias: string | null;
  heading: string | null;
  blockId: string | null;
};

/** One heading inside a Page, in document order. */
export type NoteHeading = {
  text: string;
  level: number;
  index: number;
};

/** One Block carrying a trailing `^block-id`, in document order. */
export type NoteBlockAnchor = {
  blockId: string;
  preview: string;
  blockIndex: number;
};

const validBlockIdPattern = /^[A-Za-z0-9-]{1,128}$/;
/** Matches a trailing Obsidian `^block-id` preceded by start-of-string or whitespace. */
export const trailingBlockIdPattern = /(?:^|\s)(\^([A-Za-z0-9-]{1,128}))\s*$/;

/** Whether `value` is a valid Obsidian block ID (ASCII letters, digits, hyphens). */
export function isValidBlockId(value: unknown): value is string {
  return typeof value === "string" && validBlockIdPattern.test(value);
}

/** Extracts a trailing `^block-id` from a Block's text, returning the preceding text and the ID without `^`. */
export function extractTrailingBlockId(text: string): { text: string; blockId: string } | undefined {
  const match = trailingBlockIdPattern.exec(text);
  const blockId = match?.[2];
  if (match === null || blockId === undefined) return undefined;
  return { text: text.slice(0, match.index).trimEnd(), blockId };
}

/** Normalizes heading text for case-insensitive, whitespace-collapsed, NFC-normalized anchor matching. */
export function normalizeHeadingText(text: string): string {
  const withoutId = extractTrailingBlockId(text)?.text ?? text;
  return withoutId.replace(/\s+/g, " ").trim().toLowerCase().normalize("NFC");
}

/**
 * Parses the interior of `[[...]]` into target title, optional heading or `^block-id` anchor, and optional `|alias`.
 * Returns undefined when the syntax is empty, contains line breaks or nested brackets, or has an invalid block ID.
 */
export function parseWikilink(raw: string): ParsedWikilink | undefined {
  if (raw === "" || /[\r\n[\]]/.test(raw)) return undefined;
  const pipe = raw.indexOf("|");
  const destination = pipe === -1 ? raw : raw.slice(0, pipe);
  const rawAlias = pipe === -1 ? "" : raw.slice(pipe + 1).trim();
  const alias = rawAlias === "" ? null : rawAlias;

  const hash = destination.indexOf("#");
  const rawTarget = (hash === -1 ? destination : destination.slice(0, hash)).trim();
  const target = rawTarget === "" ? null : rawTarget;

  let heading: string | null = null;
  let blockId: string | null = null;
  if (hash !== -1) {
    const rawAnchor = destination.slice(hash + 1).trim();
    if (rawAnchor === "") return undefined;
    if (rawAnchor.startsWith("^")) {
      const candidate = rawAnchor.slice(1);
      if (!isValidBlockId(candidate)) return undefined;
      blockId = candidate;
    } else {
      heading = rawAnchor;
    }
  }
  if (target === null && heading === null && blockId === null) return undefined;
  return { target, alias, heading, blockId };
}

/** Extracts normalized wikilink attributes from a ProseMirror/BlockJson `attrs` object. */
export function wikilinkAttrsOf(attrs: Readonly<Record<string, unknown>> | undefined): WikilinkAttrs {
  const note = nonEmptyString(attrs?.note);
  const alias = nonEmptyString(attrs?.alias);
  const blockId = isValidBlockId(attrs?.blockId) ? attrs.blockId : null;
  const heading = blockId !== null ? null : nonEmptyString(attrs?.heading);
  return { note, alias, heading, blockId };
}

/** The anchor portion of a wikilink, or undefined when it targets a whole Page. */
export function wikilinkAnchorOf(attrs: WikilinkAttrs): NoteAnchor | undefined {
  if (attrs.blockId !== null) return { blockId: attrs.blockId };
  if (attrs.heading !== null) return { heading: attrs.heading };
  return undefined;
}

/** Human-readable label shown on a wikilink pill in the editor and plain-text copy. */
export function noteLinkDisplayText(attrs: WikilinkAttrs, noteTitle: string | undefined): string {
  if (attrs.alias !== null) return attrs.alias;
  if (attrs.note === null) {
    if (attrs.blockId !== null) return `#^${attrs.blockId}`;
    if (attrs.heading !== null) return `#${attrs.heading}`;
    return "";
  }
  const base = noteTitle ?? "Deleted page";
  if (attrs.blockId !== null) return `${base} › ^${attrs.blockId}`;
  if (attrs.heading !== null) return `${base} › ${attrs.heading}`;
  return base;
}

/** Formats a wikilink as standard Obsidian `[[...]]` Markdown syntax. */
export function formatWikilinkMarkdown(
  targetTitle: string | null,
  attrs: { alias?: string | null; heading?: string | null; blockId?: string | null },
): string {
  const target = targetTitle === null ? "" : cleanWikiSegment(targetTitle);
  const cleanedHeading = attrs.heading == null ? "" : cleanWikiSegment(attrs.heading);
  const anchor =
    attrs.blockId != null && isValidBlockId(attrs.blockId)
      ? `#^${attrs.blockId}`
      : cleanedHeading !== ""
        ? `#${cleanedHeading}`
        : "";
  const cleanedAlias = attrs.alias == null ? "" : cleanWikiAlias(attrs.alias);
  const alias = cleanedAlias !== "" ? `|${cleanedAlias}` : "";
  if (target === "" && anchor === "") return "";
  return `[[${target}${anchor}${alias}]]`;
}

/** Formats a transclusion embed as standard Obsidian `![[...]]` Markdown syntax. */
export function formatEmbedMarkdown(
  targetTitle: string | null,
  attrs: { heading?: string | null; blockId?: string | null },
): string {
  const inner = formatWikilinkMarkdown(targetTitle, { heading: attrs.heading, blockId: attrs.blockId });
  return inner === "" ? "" : `!${inner}`;
}

/**
 * Extracts the Blocks under `heading` — starting at the matching heading and continuing until the next sibling heading
 * of equal or higher level (smaller or equal `level`). Returns undefined if no matching heading exists.
 */
export function extractSectionBlocks(blocks: readonly BlockJson[], heading: string): BlockJson[] | undefined {
  const wanted = normalizeHeadingText(heading);
  if (wanted === "") return undefined;

  const findInList = (list: readonly BlockJson[]): BlockJson[] | undefined => {
    for (let i = 0; i < list.length; i += 1) {
      const block = list[i];
      if (block === undefined || block.type === "hiddenCommentBlock") continue;
      if (block.type === "heading") {
        const text = normalizeHeadingText(plainInlineText(block.content ?? []));
        if (text === wanted) {
          const level = headingLevelOf(block);
          const section: BlockJson[] = [block];
          for (let j = i + 1; j < list.length; j += 1) {
            const next = list[j];
            if (next === undefined) continue;
            if (next.type === "heading" && headingLevelOf(next) <= level) break;
            section.push(next);
          }
          return section;
        }
        continue;
      }
      if (block.content !== undefined) {
        const nested = findInList(block.content);
        if (nested !== undefined) return nested;
      }
    }
    return undefined;
  };
  return findInList(blocks);
}

/**
 * Finds the first visible textblock carrying trailing `^blockId` (exact match first, case-insensitive fallback).
 * Skips hidden comment blocks and code blocks. Returns undefined when no matching Block exists.
 */
export function extractBlockById(blocks: readonly BlockJson[], blockId: string): BlockJson | undefined {
  if (!isValidBlockId(blockId)) return undefined;
  const lowerTarget = blockId.toLowerCase();
  let exactMatch: BlockJson | undefined;
  let caseMatch: BlockJson | undefined;

  const walk = (list: readonly BlockJson[]) => {
    for (const block of list) {
      if (exactMatch !== undefined) return;
      if (block.type === "hiddenCommentBlock" || block.type === "codeBlock") continue;
      if (block.type === "paragraph" || block.type === "heading") {
        const extracted = extractTrailingBlockId(plainInlineText(block.content ?? []));
        if (extracted !== undefined) {
          if (extracted.blockId === blockId) {
            exactMatch = block;
            return;
          }
          if (caseMatch === undefined && extracted.blockId.toLowerCase() === lowerTarget) {
            caseMatch = block;
          }
        }
      } else if (block.content !== undefined) {
        walk(block.content);
      }
    }
  };
  walk(blocks);
  return exactMatch ?? caseMatch;
}

function headingLevelOf(block: BlockJson): number {
  return typeof block.attrs?.level === "number" ? Math.min(Math.max(Math.round(block.attrs.level), 1), 6) : 1;
}

/** Collects all visible headings in `blocks` in document order (excluding hidden comment blocks). */
export function collectHeadings(blocks: readonly BlockJson[]): NoteHeading[] {
  const headings: NoteHeading[] = [];
  const walk = (list: readonly BlockJson[]) => {
    for (const block of list) {
      if (block.type === "hiddenCommentBlock") continue;
      if (block.type === "heading") {
        const raw = plainInlineText(block.content ?? []);
        const text = (extractTrailingBlockId(raw)?.text ?? raw).replace(/\s+/g, " ").trim();
        const level =
          typeof block.attrs?.level === "number" ? Math.min(Math.max(Math.round(block.attrs.level), 1), 6) : 1;
        if (text !== "") headings.push({ text, level, index: headings.length });
        continue;
      }
      if (block.content !== undefined) walk(block.content);
    }
  };
  walk(blocks);
  return headings;
}

/** Collects all Blocks carrying a trailing `^block-id` in document order (first occurrence per ID wins). */
export function collectBlockIds(blocks: readonly BlockJson[]): NoteBlockAnchor[] {
  const anchors: NoteBlockAnchor[] = [];
  const seen = new Set<string>();
  let blockIndex = 0;
  const walk = (list: readonly BlockJson[]) => {
    for (const block of list) {
      if (block.type === "hiddenCommentBlock" || block.type === "codeBlock") continue;
      if (block.type === "paragraph" || block.type === "heading") {
        const raw = plainInlineText(block.content ?? []);
        const extracted = extractTrailingBlockId(raw);
        if (extracted !== undefined) {
          const folded = extracted.blockId.toLowerCase();
          if (!seen.has(folded)) {
            seen.add(folded);
            anchors.push({
              blockId: extracted.blockId,
              preview: extracted.text.replace(/\s+/g, " ").trim(),
              blockIndex,
            });
          }
        }
        blockIndex += 1;
      } else if (block.content !== undefined) {
        walk(block.content);
      }
    }
  };
  walk(blocks);
  return anchors;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function cleanWikiSegment(value: string): string {
  return value
    .replace(/[\r\n]+/g, " ")
    .replace(/[[\]|#]/g, "")
    .trim();
}

function cleanWikiAlias(value: string): string {
  return value
    .replace(/[\r\n]+/g, " ")
    .replace(/[[\]|]/g, "")
    .trim();
}

function plainInlineText(nodes: readonly BlockJson[]): string {
  let out = "";
  for (const node of nodes) {
    if (node.marks?.some((mark) => mark.type === "hiddenComment" || mark.type === "code") === true) continue;
    if (node.type === "hardBreak") {
      out += "\n";
    } else if (node.text !== undefined) {
      out += node.text;
    } else if (node.type === "mathInline") {
      const latex = typeof node.attrs?.latex === "string" ? node.attrs.latex : "";
      out += latex;
    } else if (node.type === "noteMention") {
      const attrs = wikilinkAttrsOf(node.attrs);
      out += attrs.alias ?? attrs.heading ?? (attrs.blockId !== null ? `^${attrs.blockId}` : "");
    } else if (node.content !== undefined) {
      out += plainInlineText(node.content);
    }
  }
  return out;
}

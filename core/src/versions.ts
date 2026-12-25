// A Page's saved Versions: the thinning policy the Server and every Device apply alike (N11), the strict payload codec
// each signed `version` record seals (N9), and the diff that compares a saved snapshot with the Page as it is now.
import { decodeUtf8, encodeUtf8 } from "./bytes";
import { sealOverheadBytes } from "./cipher";
import { calloutOf } from "./callout";
import {
  collectFootnoteItems,
  noteLinkTypes,
  parseNoteProperty,
  resolveFootnoteLabels,
  taskStatusOf,
  type BlockJson,
  type FootnoteLabelResolver,
  type NoteProperty,
  type TaskStatus,
} from "./note-doc";
import { hasExactKeys, isPlainObject } from "./protocol";
import { canonicalJson, commonSubsequence } from "./sequence-diff";
import { formatEmbedMarkdown, formatWikilinkMarkdown, wikilinkAttrsOf } from "./wikilinks";

/** Maximum sealed byte length of one signed `version` record (N9); a larger Page is not saved as a Version. */
export const maxVersionRecordBytes = 4 * 1024 * 1024;

/** What a Version keeps of a Page: its title, Blocks, and properties. */
export type VersionSnapshot = { title: string; blocks: BlockJson[]; properties: NoteProperty[] };

const dayMs = 24 * 60 * 60 * 1000;
const weekMs = 7 * dayMs;
const keepAllMs = dayMs;
const keepDailyMs = 30 * dayMs;

/**
 * The Versions to keep at `now`, newest first: every one saved or filed in the last 24 hours (or later than `now`),
 * then the newest of each UTC day for 30 days, then the newest of each 7-day epoch bucket. A bucket's newest is judged
 * across all of `versions`, so the newest overall always stays, and thinning is idempotent, ignores input order, and
 * never brings a dropped Version back at a later `now`, which lets the Server and every Device converge.
 */
export function thinnedVersions<T extends { id: string; saved: number; filed?: number }>(
  versions: readonly T[],
  now: number,
): T[] {
  const newestByDay = new Map<number, T>();
  const newestByWeek = new Map<number, T>();
  for (const version of versions) {
    keepNewest(newestByDay, Math.floor(version.saved / dayMs), version);
    keepNewest(newestByWeek, Math.floor(version.saved / weekMs), version);
  }
  const kept = versions.filter((version) => {
    const age = now - version.saved;
    const filedAge = version.filed === undefined ? age : now - version.filed;
    if (age <= keepAllMs || filedAge <= keepAllMs) return true;
    const newest =
      age <= keepDailyMs
        ? newestByDay.get(Math.floor(version.saved / dayMs))
        : newestByWeek.get(Math.floor(version.saved / weekMs));
    return newest !== undefined && newestFirst(newest, version) === 0;
  });
  return kept.sort(newestFirst);
}

/** Orders Versions newest first by `saved`, then by descending `id`. */
export function newestFirst(a: { id: string; saved: number }, b: { id: string; saved: number }): number {
  if (a.saved !== b.saved) return b.saved - a.saved;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

function keepNewest<T extends { id: string; saved: number }>(newest: Map<number, T>, bucket: number, version: T): void {
  const held = newest.get(bucket);
  if (held === undefined || newestFirst(version, held) < 0) newest.set(bucket, version);
}

const payloadVersion = 1;
const payloadKeys = ["v", "title", "blocks", "properties"] as const;
const maxPayloadBytes = maxVersionRecordBytes - sealOverheadBytes;
const maxBlockDepth = 256;

/**
 * Encodes `snapshot` as canonical JSON, so equal snapshots encode to equal bytes; undefined when it would not fit
 * in a `version` record.
 */
export function encodeVersionPayload(snapshot: VersionSnapshot): Uint8Array | undefined {
  const { title, blocks, properties } = snapshot;
  const bytes = encodeUtf8(canonicalJson({ v: payloadVersion, title, blocks, properties }));
  return bytes.byteLength <= maxPayloadBytes ? bytes : undefined;
}

/** Decodes a payload `encodeVersionPayload` wrote; undefined for anything else, such as a later payload version. */
export function decodeVersionPayload(bytes: Uint8Array): VersionSnapshot | undefined {
  if (bytes.byteLength > maxPayloadBytes) return undefined;
  const text = decodeUtf8(bytes);
  if (text === undefined) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!hasExactKeys(json, payloadKeys) || Reflect.get(json, "v") !== payloadVersion) return undefined;
  const title: unknown = Reflect.get(json, "title");
  const blocks: unknown = Reflect.get(json, "blocks");
  const rawProperties: unknown = Reflect.get(json, "properties");
  if (typeof title !== "string" || !isBlockList(blocks, 0) || !Array.isArray(rawProperties)) return undefined;
  const properties: NoteProperty[] = [];
  for (const raw of rawProperties) {
    const property = parseNoteProperty(raw);
    if (property === undefined || !hasExactKeys(raw, ["key", "type", "value"])) return undefined;
    properties.push(property);
  }
  return { title, blocks, properties };
}

function isBlockList(value: unknown, depth: number): value is BlockJson[] {
  return Array.isArray(value) && depth < maxBlockDepth && value.every((block) => isBlock(block, depth));
}

function isBlock(value: unknown, depth: number): value is BlockJson {
  if (!isPlainObject(value)) return false;
  const allowed = new Set(["type", "attrs", "content", "text", "marks"]);
  if (Object.keys(value).some((key) => !allowed.has(key))) return false;
  const type: unknown = Reflect.get(value, "type");
  const attrs: unknown = Reflect.get(value, "attrs");
  const content: unknown = Reflect.get(value, "content");
  const text: unknown = Reflect.get(value, "text");
  const marks: unknown = Reflect.get(value, "marks");
  return (
    typeof type === "string" &&
    type.length > 0 &&
    (attrs === undefined || isPlainObject(attrs)) &&
    (content === undefined || isBlockList(content, depth + 1)) &&
    (text === undefined || typeof text === "string") &&
    (marks === undefined || (Array.isArray(marks) && marks.every(isMark)))
  );
}

function isMark(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const type: unknown = Reflect.get(value, "type");
  const attrs: unknown = Reflect.get(value, "attrs");
  return (
    typeof type === "string" &&
    (hasExactKeys(value, ["type"]) || (hasExactKeys(value, ["type", "attrs"]) && isPlainObject(attrs)))
  );
}

/** A run of text the same in both snapshots, only in the current Page (`added`), or only in the saved Version. */
export type TextChange = { kind: "equal" | "added" | "removed"; text: string };

/** How one top-level Block differs; a `changed` Block kept its type and carries a word-level diff of its text. */
export type BlockChange =
  | { kind: "equal" | "added" | "removed"; block: BlockJson }
  | { kind: "changed"; before: BlockJson; after: BlockJson; text: TextChange[] };

/** How one property differs, matched case-insensitively by key. */
export type PropertyChange =
  | { kind: "unchanged"; key: string; value: NoteProperty }
  | { kind: "added"; key: string; after: NoteProperty }
  | { kind: "removed"; key: string; before: NoteProperty }
  | { kind: "changed"; key: string; before: NoteProperty; after: NoteProperty };

/** What changed from a saved Version (`before`) to the Page as it is now (`after`). */
export type VersionDiff = {
  title: { changed: boolean; text: TextChange[] };
  properties: PropertyChange[];
  blocks: BlockChange[];
};

/** Compares a saved Version (`before`) with the current Page (`after`) Block by Block and word by word. */
export function diffVersionSnapshot(before: VersionSnapshot, after: VersionSnapshot): VersionDiff {
  return {
    title: { changed: before.title !== after.title, text: diffText(before.title, after.title) },
    properties: diffProperties(before.properties, after.properties),
    blocks: diffBlocks(before.blocks, after.blocks),
  };
}

function diffBlocks(before: readonly BlockJson[], after: readonly BlockJson[]): BlockChange[] {
  const beforeFootnotes = resolveFootnoteLabels(collectFootnoteItems(before));
  const afterFootnotes = resolveFootnoteLabels(collectFootnoteItems(after));
  const changes: BlockChange[] = [];
  const pairs = commonSubsequence(before.map(canonicalJson), after.map(canonicalJson));
  const ends: [number, number][] = [...pairs, [before.length, after.length]];
  let i = 0;
  let j = 0;
  for (const [nextI, nextJ] of ends) {
    const removed = before.slice(i, nextI);
    const added = after.slice(j, nextJ);
    const paired = Math.min(removed.length, added.length);
    for (let k = 0; k < Math.max(removed.length, added.length); k++) {
      const was = removed[k];
      const now = added[k];
      if (k < paired && was !== undefined && now !== undefined && was.type === now.type) {
        changes.push({
          kind: "changed",
          before: was,
          after: now,
          text: diffText(blockText(was, beforeFootnotes), blockText(now, afterFootnotes)),
        });
      } else {
        if (was !== undefined) changes.push({ kind: "removed", block: was });
        if (now !== undefined) changes.push({ kind: "added", block: now });
      }
    }
    const equal = after[nextJ];
    if (equal !== undefined) changes.push({ kind: "equal", block: equal });
    i = nextI + 1;
    j = nextJ + 1;
  }
  return changes;
}

function diffProperties(before: readonly NoteProperty[], after: readonly NoteProperty[]): PropertyChange[] {
  const was = new Map(before.map((property) => [property.key.toLowerCase(), property]));
  const now = new Map(after.map((property) => [property.key.toLowerCase(), property]));
  const keys = [...new Set([...was.keys(), ...now.keys()])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return keys.flatMap((lower): PropertyChange[] => {
    const old = was.get(lower);
    const current = now.get(lower);
    if (old === undefined && current !== undefined) return [{ kind: "added", key: current.key, after: current }];
    if (current === undefined && old !== undefined) return [{ kind: "removed", key: old.key, before: old }];
    if (old === undefined || current === undefined) return [];
    return canonicalJson(old) === canonicalJson(current)
      ? [{ kind: "unchanged", key: current.key, value: current }]
      : [{ kind: "changed", key: current.key, before: old, after: current }];
  });
}

/** Word-level diff of two texts, splitting on whitespace and keeping it, with adjacent runs of one kind merged. */
export function diffText(before: string, after: string): TextChange[] {
  const was = before.match(/\s+|\S+/g) ?? [];
  const now = after.match(/\s+|\S+/g) ?? [];
  const changes: TextChange[] = [];
  const push = (kind: TextChange["kind"], words: readonly string[]) => {
    if (words.length === 0) return;
    const text = words.join("");
    const last = changes.at(-1);
    if (last?.kind === kind) last.text += text;
    else changes.push({ kind, text });
  };
  const ends: [number, number][] = [...commonSubsequence(was, now), [was.length, now.length]];
  let i = 0;
  let j = 0;
  for (const [nextI, nextJ] of ends) {
    push("removed", was.slice(i, nextI));
    push("added", now.slice(j, nextJ));
    push("equal", now.slice(nextJ, nextJ + 1));
    i = nextI + 1;
    j = nextJ + 1;
  }
  return changes;
}

const taskBoxes: Readonly<Record<TaskStatus, string>> = { todo: "☐", done: "☑", cancelled: "⊟", question: "⍰" };

/**
 * A Block's text as the diff compares it, with child Blocks on separate lines, a box showing each to-do's status, a
 * Callout's or toggle's title as its first line, each footnote as Markdown writes it, and math as its LaTeX.
 */
export function blockText(block: BlockJson, footnotes?: FootnoteLabelResolver): string {
  if (block.text !== undefined) return block.text;
  if (block.type === "footnoteRef") return footnoteText(block.attrs, footnotes);
  if (block.type === "mathInline") return `$${stringAttr(block.attrs, "latex")}$`;
  if (block.type === "mathBlock") return stringAttr(block.attrs, "latex");
  if (block.type === noteLinkTypes.mention) {
    const attrs = wikilinkAttrsOf(block.attrs);
    return formatWikilinkMarkdown(attrs.note, attrs);
  }
  if (block.type === noteLinkTypes.embed) {
    const attrs = wikilinkAttrsOf(block.attrs);
    return formatEmbedMarkdown(attrs.note, attrs);
  }
  const parts: string[] = [];
  for (const child of block.content ?? []) {
    const text = blockText(child, footnotes);
    const isInline = child.type === "text" || child.content === undefined;
    if (parts.length > 0 && !isInline) parts.push("\n");
    parts.push(text);
  }
  const joined = parts.join("");
  switch (block.type) {
    case "taskItem":
      return `${taskBoxes[taskStatusOf(block.attrs)]} ${joined}`;
    case "callout":
      return withHeading(calloutOf(block.attrs).title, joined);
    case "details":
      return withHeading(stringAttr(block.attrs, "summary"), joined);
    case "footnoteDef": {
      const raw = stringAttr(block.attrs, "label");
      const rawId = stringAttr(block.attrs, "id");
      const label = footnotes ? footnotes.labelOf({ kind: "def", label: raw, id: rawId || null }) : raw;
      return `[^${label}]: ${joined}`;
    }
    default:
      return joined;
  }
}

function withHeading(heading: string, body: string): string {
  return heading === "" ? body : `${heading}\n${body}`;
}

function footnoteText(attrs: BlockJson["attrs"], footnotes?: FootnoteLabelResolver): string {
  if (attrs?.inline === true) return `^[${stringAttr(attrs, "content")}]`;
  const raw = stringAttr(attrs, "label");
  const rawId = stringAttr(attrs, "id");
  const label = footnotes ? footnotes.labelOf({ kind: "ref", label: raw, id: rawId || null }) : raw;
  return `[^${label}]`;
}

function stringAttr(attrs: BlockJson["attrs"], name: string): string {
  const value = attrs?.[name];
  return typeof value === "string" ? value : "";
}

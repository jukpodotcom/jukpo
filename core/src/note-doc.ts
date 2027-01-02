// A Note's Yjs document holding its title, Block body, and structured properties; hides the Yjs layout from callers.
import * as Y from "yjs";
import { canonicalJson, commonSubsequence } from "./sequence-diff";
import type { VersionSnapshot } from "./versions";
import { wikilinkAttrsOf } from "./wikilinks";

/** One footnote reference or definition used for deterministic label assignment across editor, export, and diff. */
export type FootnoteItem = {
  kind: "ref" | "def";
  label: string;
  id: string | null;
};

/** Resolves the display/export label of any footnote reference or definition in one Page. */
export type FootnoteLabelResolver = {
  labelOf: (item: FootnoteItem) => string;
};

/** Normalizes a footnote label to what Obsidian accepts: no whitespace, brackets, or carets. */
export function normalizeFootnoteLabel(raw: string): string {
  return raw.replace(/[\s[\]^]+/g, "-") || "note";
}

/**
 * Deterministically resolves footnote labels for a Page so concurrent `[^1]` inserts with distinct `id`s never collide,
 * while manually re-citing `[^1]` (with no `id`) still targets the existing definition and never renumbers it.
 */
export function resolveFootnoteLabels(items: readonly FootnoteItem[]): FootnoteLabelResolver {
  const byId = new Map<string, string>();
  const manualDefs = new Set<string>();
  const firstDefByRaw = new Map<string, string>();
  const used = new Set<string>();
  let nextNum = 1;

  for (const item of items) {
    if (item.kind === "def" && item.id === null) {
      const normalized = normalizeFootnoteLabel(item.label);
      manualDefs.add(normalized);
      used.add(normalized);
    }
  }

  const take = (preferred: string): string => {
    if (preferred !== "" && !used.has(preferred)) {
      used.add(preferred);
      return preferred;
    }
    while (used.has(String(nextNum))) nextNum++;
    const assigned = String(nextNum);
    used.add(assigned);
    return assigned;
  };

  for (const item of items) {
    if (item.id === null || byId.has(item.id)) continue;
    const preferred = item.label === "" ? "" : normalizeFootnoteLabel(item.label);
    byId.set(item.id, take(preferred));
  }

  const resolvedDefs = new Set<string>();
  for (const item of items) {
    if (item.kind !== "def" || item.id === null) continue;
    const raw = normalizeFootnoteLabel(item.label);
    const resolved = byId.get(item.id);
    if (resolved !== undefined) {
      resolvedDefs.add(resolved);
      if (!firstDefByRaw.has(raw)) firstDefByRaw.set(raw, resolved);
    }
  }

  return {
    labelOf(item) {
      if (item.id !== null) return byId.get(item.id) ?? normalizeFootnoteLabel(item.label);
      const raw = normalizeFootnoteLabel(item.label);
      if (item.kind === "ref" && !manualDefs.has(raw)) {
        if (resolvedDefs.has(raw)) return raw;
        return firstDefByRaw.get(raw) ?? raw;
      }
      return raw;
    },
  };
}

/** Collects all non-inline footnote references and definitions in `blocks` in document order. */
export function collectFootnoteItems(blocks: readonly BlockJson[], out: FootnoteItem[] = []): FootnoteItem[] {
  for (const block of blocks) {
    if ((block.type === "footnoteRef" && block.attrs?.inline !== true) || block.type === "footnoteDef") {
      const rawLabel = typeof block.attrs?.label === "string" ? block.attrs.label : "";
      const rawId = typeof block.attrs?.id === "string" && block.attrs.id !== "" ? block.attrs.id : null;
      out.push({ kind: block.type === "footnoteRef" ? "ref" : "def", label: rawLabel, id: rawId });
    }
    if (block.content !== undefined) collectFootnoteItems(block.content, out);
  }
  return out;
}

/** Whether a document in SpaceTree is an ordinary Page or a standalone Obsidian Base. */
export type NoteKind = "page" | "base";

/** Default starter YAML written into a newly created standalone Base. */
export const defaultBaseYaml = [
  "views:",
  "  - type: table",
  "    name: Table",
  "    order: [file.name, file.folder, file.tags]",
  "  - type: cards",
  "    name: Cards",
  "    order: [file.name, file.folder, file.tags]",
  "  - type: list",
  "    name: List",
  "    order: [file.name, file.folder]",
  "",
].join("\n");

/** Encoded state of a Note with no title and no Blocks. */
export const emptyNoteState: Uint8Array = Y.encodeStateAsUpdate(new Y.Doc());

/** Merges multiple Yjs updates for the same document into one compact update. */
export function mergeDocumentUpdates(updates: readonly Uint8Array[]): Uint8Array {
  return Y.mergeUpdates([...updates]);
}

/**
 * Whether applying `update` onto `baseState` leaves Yjs structs or deletes waiting on missing causal dependencies,
 * such as an edit made on top of another Account's dropped refused edits.
 */
export function hasUnappliedDependencies(baseState: Uint8Array, update: Uint8Array): boolean {
  const doc = new Y.Doc();
  try {
    if (baseState.length > 0) Y.applyUpdate(doc, baseState);
    Y.applyUpdate(doc, update);
    const pending = doc.store.pendingStructs;
    return (pending !== null && pending.missing.size > 0) || doc.store.pendingDs !== null;
  } finally {
    doc.destroy();
  }
}

/** Block types that link to another Note via a string `note` attribute. */
export const noteLinkTypes = { block: "noteLink", mention: "noteMention", embed: "noteEmbed" } as const;

/** Block types that show an Attachment via a string `attachment` attribute; an image without one is web-only. */
export const attachmentBlockTypes = { image: "image", file: "file" } as const;

/** An image Block's chosen size in CSS pixels; null shows the picture at its own size. */
export type ImageSize = { width: number | null; height: number | null };

export const minImageDimension = 32;
export const maxImageDimension = 4096;
const maxPdfPage = 99_999;

/** A width or height an image Block keeps: a positive number rounded and held to 32–4096 pixels, else null. */
export function imageDimension(value: unknown): number | null {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isFinite(number) || number <= 0) return null;
  return Math.min(Math.max(Math.round(number), minImageDimension), maxImageDimension);
}

/**
 * The size an image Block's `attrs` hold. A height is kept only beside a width, since Obsidian writes a size as `|300`
 * or `|300x200` and has no way to name a height alone.
 */
export function imageSizeOf(attrs: Readonly<Record<string, unknown>> | undefined): ImageSize {
  const width = imageDimension(attrs?.width);
  return { width, height: width === null ? null : imageDimension(attrs?.height) };
}

/** A PDF page a file Block points at: a whole number from 1, else null. */
export function pdfPage(value: unknown): number | null {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isInteger(number) && number >= 1 && number <= maxPdfPage ? number : null;
}

const linkNames: ReadonlySet<string> = new Set(Object.values(noteLinkTypes));
const attachmentNames: ReadonlySet<string> = new Set(Object.values(attachmentBlockTypes));

/** Attachment IDs referenced by `image` and `file` Blocks in `blocks`, recursively. */
export function blockAttachmentIds(blocks: readonly BlockJson[], out = new Set<string>()): Set<string> {
  for (const block of blocks) {
    if (attachmentNames.has(block.type)) {
      const id = block.attrs?.attachment;
      if (typeof id === "string" && id.length > 0) out.add(id);
    }
    if (block.content !== undefined) blockAttachmentIds(block.content, out);
  }
  return out;
}

/** A Block or text run in ProseMirror JSON shape, matching the editor's Yjs binding. */
export type BlockJson = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: BlockJson[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
};

/** One to-do checkbox item inside a Note, addressed by its 0-based document order. */
export type NoteTask = {
  index: number;
  text: string;
  checked: boolean;
};

/**
 * Where a to-do stands. Only `done` is checked, so everything that counts checked to-dos, such as `note_tasks`, counts
 * a cancelled or open question to-do as still open.
 */
export type TaskStatus = "todo" | "done" | "cancelled" | "question";

/** The character Obsidian writes between a to-do's brackets for each status, as in `- [?] `. */
export const taskMarkers: Readonly<Record<TaskStatus, string>> = {
  todo: " ",
  done: "x",
  cancelled: "-",
  question: "?",
};

/** The status a to-do's bracket character stands for, `X` included; undefined for one that is not a status. */
export function taskStatusOfMarker(marker: string): TaskStatus | undefined {
  const statuses: readonly TaskStatus[] = ["todo", "done", "cancelled", "question"];
  return marker === "X" ? "done" : statuses.find((status) => taskMarkers[status] === marker);
}

/** The `taskItem` attributes for `status`, keeping `checked` for Devices and indexes that know only checked or not. */
export function taskAttributes(status: TaskStatus): { checked: boolean; status: TaskStatus } {
  return { checked: status === "done", status };
}

/**
 * The status a `taskItem`'s `attrs` hold. `checked` wins, so a Device that only knows checked or not can still tick a
 * cancelled to-do done, and a to-do unticked there is open again rather than its old status.
 */
export function taskStatusOf(attrs: Readonly<Record<string, unknown>> | undefined): TaskStatus {
  if (attrs?.checked === true || attrs?.checked === "true") return "done";
  return attrs?.status === "cancelled" || attrs?.status === "question" ? attrs.status : "todo";
}

/** Supported Obsidian-compatible Page property types stored in `Y.Map("properties")`. */
export const propertyTypes = ["text", "number", "checkbox", "date", "list", "tags", "page"] as const;
export type PropertyType = (typeof propertyTypes)[number];

/** Typed value of one Page property. */
export type PropertyValue =
  | { type: "text"; value: string }
  | { type: "number"; value: number | null }
  | { type: "checkbox"; value: boolean }
  | { type: "date"; value: string | null }
  | { type: "list"; value: string[] }
  | { type: "tags"; value: string[] }
  | { type: "page"; value: string | null };

/** One structured property on a Page. */
export type NoteProperty = { key: string } & PropertyValue;

/** Returns true when `value` is one of the supported Page property types. */
export function isPropertyType(value: string): value is PropertyType {
  return propertyTypes.some((candidate) => candidate === value);
}

/** Default empty value for a newly added property of `type`. */
export function defaultPropertyValue(type: PropertyType): PropertyValue {
  switch (type) {
    case "text":
      return { type: "text", value: "" };
    case "number":
      return { type: "number", value: null };
    case "checkbox":
      return { type: "checkbox", value: false };
    case "date":
      return { type: "date", value: null };
    case "list":
      return { type: "list", value: [] };
    case "tags":
      return { type: "tags", value: [] };
    case "page":
      return { type: "page", value: null };
  }
}

/** Converts a property value to `target`, preserving compatible data and falling back to the empty default. */
export function convertPropertyValue(
  current: PropertyValue,
  target: PropertyType,
  resolvePageTitle?: (noteId: string) => string | undefined,
): PropertyValue {
  if (current.type === target) return sanitizePropertyValue(current);
  switch (target) {
    case "text":
      if (current.type === "number")
        return { type: "text", value: current.value === null ? "" : String(current.value) };
      if (current.type === "checkbox") return { type: "text", value: current.value ? "true" : "false" };
      if (current.type === "date") return { type: "text", value: current.value ?? "" };
      if (current.type === "list" || current.type === "tags") {
        return { type: "text", value: current.value.join(", ") };
      }
      return { type: "text", value: current.value === null ? "" : (resolvePageTitle?.(current.value) ?? "") };
    case "number":
      if (current.type === "text") {
        const trimmed = current.value.trim();
        const parsed = trimmed.length > 0 ? Number(trimmed) : Number.NaN;
        return { type: "number", value: Number.isFinite(parsed) ? parsed : null };
      }
      if (current.type === "checkbox") return { type: "number", value: current.value ? 1 : 0 };
      return defaultPropertyValue("number");
    case "checkbox":
      if (current.type === "text") {
        const lower = current.value.trim().toLowerCase();
        return { type: "checkbox", value: lower === "true" || lower === "yes" || lower === "1" };
      }
      if (current.type === "number") return { type: "checkbox", value: current.value !== null && current.value !== 0 };
      return defaultPropertyValue("checkbox");
    case "date":
      if (current.type === "text") return sanitizePropertyValue({ type: "date", value: current.value.trim() || null });
      return defaultPropertyValue("date");
    case "list":
    case "tags":
      if (current.type === "list" || current.type === "tags") {
        return sanitizePropertyValue({ type: target, value: current.value });
      }
      if (current.type === "text") {
        const parts = current.value
          .split(",")
          .map((part) => part.trim())
          .filter((part) => part.length > 0);
        return sanitizePropertyValue({ type: target, value: parts });
      }
      if (current.type === "number" && current.value !== null) {
        return sanitizePropertyValue({ type: target, value: [String(current.value)] });
      }
      if (current.type === "date" && current.value !== null) {
        return sanitizePropertyValue({ type: target, value: [current.value] });
      }
      return defaultPropertyValue(target);
    case "page":
      return defaultPropertyValue("page");
  }
}

/** One inline `#tag` occurrence found inside plain text. */
export type InlineTagMatch = {
  /** Normalized tag name without the leading `#`. */
  tag: string;
  /** Start offset of the `#` character in the input string. */
  start: number;
  /** End offset (exclusive) of the tag in the input string. */
  end: number;
};

const inlineTagPattern = /(^|[\s([{])#((?:[\p{L}\p{M}\p{N}\p{Extended_Pictographic}_/-]|\u200d|\ufe0f)+)/gu;
const hasTagContent = /[\p{L}\p{Extended_Pictographic}_]/u;

/**
 * Case-folds and NFC-normalizes a tag for case-insensitive comparison across Unicode scripts (e.g. `σ`/`ς`/`Σ`).
 * Note: upper-then-lower folding also folds `ß` to `ss`, which is slightly stricter than Obsidian's `toLowerCase()`.
 */
export function foldTag(tag: string): string {
  return tag.normalize("NFC").toUpperCase().toLowerCase();
}

/** Returns true when `raw` (without leading `#`) is a valid single inline `#tag` token. */
export function isValidInlineTag(raw: string): boolean {
  const clean = raw.normalize("NFC");
  if (clean.length === 0) return false;
  const matches = findInlineTags(`#${clean}`);
  return matches.length === 1 && matches[0]?.start === 0 && matches[0].end === clean.length + 1;
}

/** Ranks `existingTags` matching `query` (prefix first, then substring), preserving caller order within each tier. */
export function rankTags(
  query: string,
  existingTags: readonly string[],
  options?: { limit?: number; exclude?: readonly string[] },
): string[] {
  const foldedQuery = foldTag(query.trim().replace(/^#+/, ""));
  const excluded = new Set((options?.exclude ?? []).map(foldTag));
  const seen = new Set<string>();
  const prefix: string[] = [];
  const contains: string[] = [];

  for (const tag of existingTags) {
    const folded = foldTag(tag);
    if (excluded.has(folded) || seen.has(folded)) continue;
    seen.add(folded);
    if (foldedQuery.length === 0 || folded.startsWith(foldedQuery)) {
      prefix.push(tag);
    } else if (folded.includes(foldedQuery)) {
      contains.push(tag);
    }
  }

  const combined = [...prefix, ...contains];
  return options?.limit === undefined ? combined : combined.slice(0, options.limit);
}

/** Finds Obsidian-compatible inline `#tags` in `text`, ignoring numeric-only tokens like `#123`. */
export function findInlineTags(text: string): InlineTagMatch[] {
  const matches: InlineTagMatch[] = [];
  inlineTagPattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = inlineTagPattern.exec(text)) !== null) {
    const prefix = match[1] ?? "";
    const rawTag = match[2] ?? "";
    const rawClean = rawTag.replace(/\/+$/, "");
    if (rawClean.length === 0 || rawClean.startsWith("/") || !hasTagContent.test(rawClean)) continue;
    const start = match.index + prefix.length;
    matches.push({ tag: rawClean.normalize("NFC"), start, end: start + 1 + rawClean.length });
  }
  return matches;
}

/** Validates and trims a property key for YAML frontmatter compatibility; returns undefined if invalid. */
export function normalizePropertyKey(raw: string): string | undefined {
  const key = raw.trim().normalize("NFC");
  if (key.length === 0 || key.length > 120) return undefined;
  if (/[\r\n\t:]/.test(key)) return undefined;
  return key;
}

/** Reads one stored property as a snapshot holds it; undefined unless its key is normalized and its value valid. */
export function parseNoteProperty(raw: unknown): NoteProperty | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const key: unknown = Reflect.get(raw, "key");
  if (typeof key !== "string" || normalizePropertyKey(key) !== key) return undefined;
  const value = parsePropertyValue(raw);
  return value === undefined ? undefined : { key, ...value };
}

const mergedOrigin = Symbol("merged");
const overlappingMarkSuffix = /--[a-zA-Z0-9+/=]{8}$/;

export class NoteDoc {
  readonly #doc = new Y.Doc();

  /** Throws if `state` is not a valid Yjs update. */
  constructor(state: Uint8Array) {
    Y.applyUpdate(this.#doc, state);
  }

  get title(): string {
    return this.#titleText().toString();
  }

  /** Applies only the minimal character diff so concurrent edits elsewhere in the title survive merging. */
  set title(title: string) {
    const text = this.#titleText();
    const current = text.toString();
    if (current === title) return;
    const [start, end] = changedRange(current, title);
    this.#doc.transact(() => {
      text.delete(start, current.length - end - start);
      text.insert(start, title.slice(start, title.length - end));
    });
  }

  /** Title Yjs text type for binding undo history across both title and body. */
  get titleText(): Y.Text {
    return this.#titleText();
  }

  /** Body fragment bound directly by the ProseMirror/Tiptap editor. */
  get body(): Y.XmlFragment {
    return this.#doc.getXmlFragment("body");
  }

  /** Body Blocks as ProseMirror JSON. */
  get blocks(): BlockJson[] {
    return this.body.toArray().flatMap(toJson);
  }

  /** Whether this document is an ordinary Page or a standalone Base. */
  get kind(): NoteKind {
    return this.#doc.getMap<unknown>("meta").get("kind") === "base" ? "base" : "page";
  }

  /** Marks this document as a Page or a standalone Base in one transaction. */
  setKind(kind: NoteKind): void {
    const meta = this.#doc.getMap<unknown>("meta");
    if (this.kind === kind) return;
    this.#doc.transact(() => {
      if (kind === "base") meta.set("kind", "base");
      else meta.delete("kind");
    });
  }

  /** Raw `.base` YAML text for a standalone Base document. */
  get baseYaml(): string {
    return this.#doc.getText("base").toString();
  }

  /** Replaces the `.base` YAML text in one transaction when it changed. */
  setBaseYaml(yaml: string): void {
    const text = this.#doc.getText("base");
    if (text.toString() === yaml) return;
    this.#doc.transact(() => {
      text.delete(0, text.length);
      text.insert(0, yaml);
    });
  }

  /** Replaces every Block in one transaction. */
  set blocks(blocks: BlockJson[]) {
    const body = this.body;
    this.#doc.transact(() => {
      body.delete(0, body.length);
      body.insert(0, toYjs(blocks));
    });
  }

  /** Distinct Note IDs referenced by link Blocks, mentions, or `page` properties inside this Note. */
  get linkedNotes(): Set<string> {
    const ids = new Set(referencedIds(this.body, linkNames, "note"));
    for (const prop of this.properties) {
      if (prop.type === "page" && prop.value !== null) ids.add(prop.value);
    }
    return ids;
  }

  /** Distinct tags stored in `tags`-typed Page properties, deduplicated case-insensitively. */
  get propertyTags(): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const prop of this.properties) {
      if (prop.type !== "tags") continue;
      for (const tag of prop.value) {
        const folded = foldTag(tag);
        if (seen.has(folded)) continue;
        seen.add(folded);
        out.push(tag);
      }
    }
    return out;
  }

  /** Distinct inline `#tags` written in the body outside code blocks, inline code, and links. */
  get inlineTags(): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    collectInlineTags(this.body, seen, out);
    return out;
  }

  /** Combined distinct tags from `tags` properties and inline `#tags`, deduplicated case-insensitively. */
  get allTags(): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const tag of [...this.propertyTags, ...this.inlineTags]) {
      const folded = foldTag(tag);
      if (seen.has(folded)) continue;
      seen.add(folded);
      out.push(tag);
    }
    return out;
  }

  /** All valid structured properties on this Page, sorted deterministically by key. */
  get properties(): NoteProperty[] {
    const map = this.#propertiesMap();
    const byLower = new Map<string, NoteProperty>();
    const rawKeys = [...map.keys()].sort(compareCodeUnits);
    for (const rawKey of rawKeys) {
      const key = normalizePropertyKey(rawKey);
      if (key === undefined) continue;
      const parsed = parsePropertyValue(map.get(rawKey));
      if (parsed === undefined) continue;
      byLower.set(key.toLowerCase(), { key, ...parsed });
    }
    return [...byLower.values()].sort((a, b) => compareCodeUnits(a.key.toLowerCase(), b.key.toLowerCase()));
  }

  /** Returns one property by case-insensitive key, or undefined if absent. */
  getProperty(key: string): NoteProperty | undefined {
    const normalized = normalizePropertyKey(key);
    if (normalized === undefined) return undefined;
    const lower = normalized.toLowerCase();
    return this.properties.find((prop) => prop.key.toLowerCase() === lower);
  }

  /**
   * Sets a property value under `key` (matching existing keys case-insensitively to prevent duplicates).
   * Returns true if the document changed; returns false on invalid keys or identical values.
   */
  setProperty(key: string, value: PropertyValue): boolean {
    const normalized = normalizePropertyKey(key);
    if (normalized === undefined) return false;
    const sanitized = sanitizePropertyValue(value);
    const map = this.#propertiesMap();
    const existingKeys = findMatchingKeys(map, normalized);
    const currentKey = existingKeys[0];
    if (
      existingKeys.length === 1 &&
      currentKey === normalized &&
      propertyValuesEqual(parsePropertyValue(map.get(currentKey)), sanitized)
    ) {
      return false;
    }
    this.#doc.transact(() => {
      for (const oldKey of existingKeys) {
        if (oldKey !== normalized) map.delete(oldKey);
      }
      map.set(normalized, sanitized);
    });
    return true;
  }

  /**
   * Renames an existing property from `oldKey` to `newKey` in one transaction.
   * Refuses if `oldKey` does not exist or `newKey` collides with a different property.
   */
  renameProperty(oldKey: string, newKey: string): boolean {
    const from = normalizePropertyKey(oldKey);
    const to = normalizePropertyKey(newKey);
    if (from === undefined || to === undefined) return false;
    const map = this.#propertiesMap();
    const resolved = resolveMatchingProperty(map, from);
    if (resolved === undefined) return false;
    if (resolved.winningKey === to && resolved.keys.length === 1) return false;
    if (from.toLowerCase() !== to.toLowerCase() && resolveMatchingProperty(map, to) !== undefined) {
      return false;
    }
    const staleTargetKeys = from.toLowerCase() === to.toLowerCase() ? [] : findMatchingKeys(map, to);
    this.#doc.transact(() => {
      for (const k of resolved.keys) map.delete(k);
      for (const k of staleTargetKeys) map.delete(k);
      map.set(to, resolved.value);
    });
    return true;
  }

  /** Removes a property by case-insensitive key. Returns true if a property was removed. */
  deleteProperty(key: string): boolean {
    const normalized = normalizePropertyKey(key);
    if (normalized === undefined) return false;
    const map = this.#propertiesMap();
    const matches = findMatchingKeys(map, normalized);
    if (matches.length === 0) return false;
    this.#doc.transact(() => {
      for (const k of matches) map.delete(k);
    });
    return true;
  }

  /**
   * The body as search reads it, NFC-normalized with one line per Block: its text, the title `titleOf` gives each
   * linked Page, image captions, and file names.
   */
  searchText(titleOf: (noteId: string) => string | undefined): string {
    return searchableText(this.body, titleOf)
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter((line) => line.length > 0)
      .join("\n")
      .normalize("NFC");
  }

  /** Distinct Attachment IDs shown by image or file Blocks anywhere inside this Note. */
  get referencedAttachments(): Set<string> {
    return new Set(referencedIds(this.body, attachmentNames, "attachment"));
  }

  /** All to-do items in this Note in document order, including nested subtasks. */
  tasks(titleOf?: (noteId: string) => string | undefined): NoteTask[] {
    return collectTaskElements(this.body).map((item, index) => ({
      index,
      text: taskItemText(item, titleOf),
      checked: isTaskChecked(item),
    }));
  }

  /**
   * Sets the `checked` state of the `index`-th to-do item in document order.
   * When `expectedText` is given, verifies the item matches it (falling back to a unique matching item with the
   * opposite checked state if concurrent edits shifted indices) so a stale index never toggles the wrong task.
   * Returns true if a matching item existed and its checked state changed, its status becoming done or open with it.
   */
  setTaskChecked(
    index: number,
    checked: boolean,
    options?: { expectedText?: string; titleOf?: (noteId: string) => string | undefined },
  ): boolean {
    if (!Number.isInteger(index) || index < 0) return false;
    const items = collectTaskElements(this.body);
    const expectedText = options?.expectedText;
    let item = items[index];
    if (expectedText !== undefined) {
      if (item === undefined || taskItemText(item, options?.titleOf) !== expectedText) {
        const candidates = items.filter(
          (candidate) =>
            taskItemText(candidate, options?.titleOf) === expectedText && isTaskChecked(candidate) !== checked,
        );
        if (candidates.length !== 1) return false;
        item = candidates[0];
      }
    }
    if (item === undefined) return false;
    if (isTaskChecked(item) === checked) return false;
    const attributes: Y.XmlElement<Record<string, NonNullable<unknown>>> = item;
    const set = taskAttributes(checked ? "done" : "todo");
    this.#doc.transact(() => {
      attributes.setAttribute("checked", set.checked);
      attributes.setAttribute("status", set.status);
    });
    return true;
  }

  /** The title, Blocks, and properties a Version of this Page keeps. */
  get snapshot(): VersionSnapshot {
    return { title: this.title, blocks: this.blocks, properties: this.properties };
  }

  /**
   * Makes this Page read as `snapshot` in one transaction, as one undoable edit that merges like any other. Unchanged
   * top-level Blocks and properties are left in place, so comments anchored in them and concurrent edits to them stay.
   */
  replaceSnapshot(snapshot: VersionSnapshot): void {
    const wanted = new Map<string, NoteProperty>();
    for (const property of snapshot.properties) {
      const key = normalizePropertyKey(property.key);
      if (key !== undefined) wanted.set(key.toLowerCase(), { ...property, key });
    }
    const map = this.#propertiesMap();
    this.#doc.transact(() => {
      this.title = snapshot.title;
      this.#replaceBlocks(snapshot.blocks);
      for (const rawKey of [...map.keys()]) {
        const key = normalizePropertyKey(rawKey);
        if (key !== undefined && wanted.get(key.toLowerCase())?.key !== rawKey) map.delete(rawKey);
      }
      for (const { key, ...value } of wanted.values()) {
        const sanitized = sanitizePropertyValue(value);
        if (!propertyValuesEqual(parsePropertyValue(map.get(key)), sanitized)) map.set(key, sanitized);
      }
    });
  }

  /** Full Yjs state encoded as a single update. */
  get state(): Uint8Array {
    return Y.encodeStateAsUpdate(this.#doc);
  }

  /** Merges a remote Yjs update in any order; throws if `update` is invalid. */
  apply(update: Uint8Array): void {
    Y.applyUpdate(this.#doc, update, mergedOrigin);
  }

  /** Subscribes to every update on this document, local or applied. */
  onUpdate(listener: (update: Uint8Array) => void): () => void {
    const handler = (update: Uint8Array) => listener(update);
    this.#doc.on("update", handler);
    return () => this.#doc.off("update", handler);
  }

  /** Subscribes only to local edits, excluding updates merged via `apply`. */
  onEdit(listener: (update: Uint8Array) => void): () => void {
    const handler = (update: Uint8Array, origin: unknown) => {
      if (origin !== mergedOrigin) listener(update);
    };
    this.#doc.on("update", handler);
    return () => this.#doc.off("update", handler);
  }

  destroy(): void {
    this.#doc.destroy();
  }

  #titleText(): Y.Text {
    return this.#doc.getText("title");
  }

  // Replaces only the top-level Blocks outside a longest run of unchanged ones, or all of them when the body holds
  // loose text that does not map one Block to one child.
  #replaceBlocks(blocks: BlockJson[]): void {
    const body = this.body;
    const children = body.toArray();
    const current = children.flatMap(toJson);
    const aligned = current.length === children.length && blocks.every((block) => block.type !== "text");
    if (!aligned) {
      body.delete(0, body.length);
      body.insert(0, toYjs(blocks));
      return;
    }
    const pairs = commonSubsequence(current.map(canonicalJson), blocks.map(canonicalJson));
    // Each unchanged pair bounds a gap; filling gaps from the last keeps earlier indices valid.
    const bounds: [number, number][] = [[-1, -1], ...pairs, [current.length, blocks.length]];
    for (let index = bounds.length - 1; index > 0; index--) {
      const [currentEnd, wantedEnd] = bounds[index] ?? [0, 0];
      const [currentBefore, wantedBefore] = bounds[index - 1] ?? [-1, -1];
      const currentStart = currentBefore + 1;
      const wantedStart = wantedBefore + 1;
      if (currentEnd > currentStart) body.delete(currentStart, currentEnd - currentStart);
      if (wantedEnd > wantedStart) body.insert(currentStart, toYjs(blocks.slice(wantedStart, wantedEnd)));
    }
  }

  #propertiesMap(): Y.Map<unknown> {
    return this.#doc.getMap("properties");
  }
}

function collectInlineTags(node: Y.XmlFragment | Y.XmlElement, seen: Set<string>, out: string[]): void {
  let plainRun = "";
  const flush = () => {
    if (plainRun.length === 0) return;
    for (const match of findInlineTags(plainRun)) {
      const folded = foldTag(match.tag);
      if (seen.has(folded)) continue;
      seen.add(folded);
      out.push(match.tag);
    }
    plainRun = "";
  };

  for (const child of node.toArray()) {
    if (child instanceof Y.XmlText) {
      const delta: { insert: unknown; attributes?: Record<string, unknown> }[] = child.toDelta();
      for (const { insert, attributes = {} } of delta) {
        if (typeof insert !== "string") {
          plainRun += "\ufffc";
          continue;
        }
        const excluded = Object.keys(attributes).some((name) => {
          const mark = name.replace(overlappingMarkSuffix, "");
          return mark === "code" || mark === "link";
        });
        plainRun += excluded ? "\ufffc" : insert;
      }
    } else if (child instanceof Y.XmlElement) {
      if (child.nodeName === "codeBlock") {
        flush();
      } else if (child.nodeName === "hardBreak") {
        plainRun += "\n";
      } else if (child.length === 0) {
        // Inline leaf element (e.g. noteMention): blocks `^` so `[[Page]]#x` is not a tag.
        plainRun += "\ufffc";
      } else {
        flush();
        collectInlineTags(child, seen, out);
      }
    }
  }
  flush();
}

function toJson(child: Y.XmlElement | Y.XmlText | Y.XmlHook): BlockJson[] {
  if (child instanceof Y.XmlText) {
    const delta: { insert: unknown; attributes?: Record<string, unknown> }[] = child.toDelta();
    return delta.flatMap(({ insert, attributes = {} }) => {
      if (typeof insert !== "string") return [];
      const marks = Object.entries(attributes).map(([name, value]) => {
        const type = name.replace(overlappingMarkSuffix, "");
        const attrs =
          typeof value === "object" && value !== null && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value))
            : {};
        return Object.keys(attrs).length > 0 ? { type, attrs } : { type };
      });
      return [marks.length > 0 ? { type: "text", text: insert, marks } : { type: "text", text: insert }];
    });
  }
  if (!(child instanceof Y.XmlElement)) return [];
  const block: BlockJson = { type: child.nodeName };
  const attrs: Record<string, unknown> = child.getAttributes();
  if (Object.keys(attrs).length > 0) block.attrs = attrs;
  const content = child.toArray().flatMap(toJson);
  if (content.length > 0) block.content = content;
  return [block];
}

function toYjs(blocks: BlockJson[]): (Y.XmlElement | Y.XmlText)[] {
  const made: (Y.XmlElement | Y.XmlText)[] = [];
  let runs: { insert: string; attributes: Record<string, unknown> }[] = [];
  const flushText = () => {
    if (runs.length === 0) return;
    const text = new Y.XmlText();
    text.applyDelta(runs);
    made.push(text);
    runs = [];
  };
  for (const block of blocks) {
    if (block.type === "text") {
      const attributes = Object.fromEntries((block.marks ?? []).map((mark) => [mark.type, mark.attrs ?? {}]));
      if (block.text) runs.push({ insert: block.text, attributes });
      continue;
    }
    flushText();
    const element = new Y.XmlElement(block.type);
    const attributes: Y.XmlElement<Record<string, NonNullable<unknown>>> = element;
    for (const [key, value] of Object.entries(block.attrs ?? {})) {
      if (value !== null && value !== undefined) attributes.setAttribute(key, value);
    }
    element.insert(0, toYjs(block.content ?? []));
    made.push(element);
  }
  flushText();
  return made;
}

const captionAttribute: ReadonlyMap<string, string> = new Map([
  [attachmentBlockTypes.image, "alt"],
  [attachmentBlockTypes.file, "name"],
  ["mathBlock", "latex"],
]);

// Every Block element starts a line; a Page link, block or inline, reads as its title within the line around it, and
// inline math as its LaTeX. Author hidden comments stay out of search and task labels, as Obsidian hides them in
// Reading View.
function searchableText(node: Y.XmlFragment | Y.XmlElement, titleOf: (noteId: string) => string | undefined): string {
  return node
    .toArray()
    .map((child) => {
      if (child instanceof Y.XmlText) return plainRuns(child);
      if (!(child instanceof Y.XmlElement)) return "";
      if (child.nodeName === "hiddenCommentBlock") return "";
      if (child.nodeName === "mathInline") {
        const latex: unknown = child.getAttribute("latex");
        return typeof latex === "string" ? ` ${latex} ` : " ";
      }
      if (linkNames.has(child.nodeName)) {
        const attrs = wikilinkAttrsOf({
          note: child.getAttribute("note"),
          alias: child.getAttribute("alias"),
          heading: child.getAttribute("heading"),
          blockId: child.getAttribute("blockId"),
        });
        const parts: string[] = [];
        if (attrs.alias !== null) parts.push(attrs.alias);
        if (attrs.note !== null) {
          const title = titleOf(attrs.note);
          if (title !== undefined && title !== "") parts.push(title);
        }
        if (attrs.heading !== null) parts.push(attrs.heading);
        if (attrs.blockId !== null) parts.push(attrs.blockId);
        return parts.length > 0 ? ` ${parts.join(" ")} ` : " ";
      }
      const attribute = captionAttribute.get(child.nodeName);
      const caption: unknown = attribute === undefined ? undefined : child.getAttribute(attribute);
      return `\n${typeof caption === "string" ? caption : ""}\n${searchableText(child, titleOf)}\n`;
    })
    .join("");
}

function plainRuns(text: Y.XmlText): string {
  const delta: { insert: unknown; attributes?: Record<string, unknown> }[] = text.toDelta();
  return delta
    .filter(({ attributes }) => !isHiddenCommentAttr(attributes?.hiddenComment))
    .map(({ insert }) => (typeof insert === "string" ? insert : ""))
    .join("");
}

function isHiddenCommentAttr(value: unknown): boolean {
  return value !== undefined && value !== null && value !== false;
}

const nestedListNames: ReadonlySet<string> = new Set(["taskList", "bulletList", "orderedList"]);

function collectTaskElements(node: Y.XmlFragment | Y.XmlElement): Y.XmlElement[] {
  const items: Y.XmlElement[] = [];
  for (const child of node.toArray()) {
    if (!(child instanceof Y.XmlElement)) continue;
    if (child.nodeName === "taskItem") items.push(child);
    items.push(...collectTaskElements(child));
  }
  return items;
}

function isTaskChecked(item: Y.XmlElement): boolean {
  return taskStatusOf({ checked: item.getAttribute("checked") }) === "done";
}

function taskItemText(node: Y.XmlElement, titleOf?: (noteId: string) => string | undefined): string {
  return ownText(node, titleOf).replace(/\s+/g, " ").trim().normalize("NFC");
}

function ownText(node: Y.XmlElement, titleOf?: (noteId: string) => string | undefined): string {
  return node
    .toArray()
    .map((child) => {
      if (child instanceof Y.XmlText) return plainRuns(child);
      if (!(child instanceof Y.XmlElement)) return "";
      if (nestedListNames.has(child.nodeName) || child.nodeName === "hiddenCommentBlock") return "";
      if (child.nodeName === "mathInline" || child.nodeName === "mathBlock") {
        const latex: unknown = child.getAttribute("latex");
        return typeof latex === "string" ? ` ${latex} ` : " ";
      }
      if (linkNames.has(child.nodeName)) {
        const attrs = wikilinkAttrsOf({
          note: child.getAttribute("note"),
          alias: child.getAttribute("alias"),
          heading: child.getAttribute("heading"),
          blockId: child.getAttribute("blockId"),
        });
        const label =
          attrs.alias ?? (attrs.note !== null ? (titleOf?.(attrs.note) ?? "") : (attrs.heading ?? attrs.blockId ?? ""));
        return label !== "" ? ` ${label} ` : " ";
      }
      return ` ${ownText(child, titleOf)} `;
    })
    .join("");
}

function referencedIds(node: Y.XmlFragment | Y.XmlElement, types: ReadonlySet<string>, attribute: string): string[] {
  return node.toArray().flatMap((child) => {
    if (!(child instanceof Y.XmlElement)) return [];
    const id: unknown = child.getAttribute(attribute);
    if (types.has(child.nodeName) && typeof id === "string" && id.length > 0) return [id];
    return referencedIds(child, types, attribute);
  });
}

// Common prefix and suffix lengths without splitting UTF-16 surrogate pairs.
function changedRange(before: string, after: string): [number, number] {
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before[start] === after[start]) start++;
  if (start > 0 && isHighSurrogate(before.charCodeAt(start - 1))) start--;
  let end = 0;
  while (end < limit - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  if (end > 0 && isLowSurrogate(before.charCodeAt(before.length - end))) end--;
  return [start, end];
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

const isoDatePattern = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoDate(value: string): boolean {
  const match = isoDatePattern.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function findMatchingKeys(map: Y.Map<unknown>, normalized: string): string[] {
  const lower = normalized.toLowerCase();
  const matches: string[] = [];
  for (const existing of map.keys()) {
    const clean = normalizePropertyKey(existing);
    if (clean !== undefined && clean.toLowerCase() === lower) matches.push(existing);
  }
  return matches.sort(compareCodeUnits);
}

function resolveMatchingProperty(
  map: Y.Map<unknown>,
  normalized: string,
): { keys: string[]; winningKey: string; value: PropertyValue } | undefined {
  const keys = findMatchingKeys(map, normalized);
  let winningKey: string | undefined;
  let value: PropertyValue | undefined;
  for (const rawKey of keys) {
    const parsed = parsePropertyValue(map.get(rawKey));
    if (parsed !== undefined) {
      winningKey = rawKey;
      value = parsed;
    }
  }
  if (winningKey === undefined || value === undefined) return undefined;
  return { keys, winningKey, value };
}

function sanitizeTags(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = item.trim().replace(/^#+/, "").normalize("NFC");
    if (clean.length === 0) continue;
    const folded = foldTag(clean);
    if (seen.has(folded)) continue;
    seen.add(folded);
    out.push(clean);
  }
  return out;
}

function sanitizeList(raw: readonly string[]): string[] {
  const out: string[] = [];
  for (const item of raw) {
    const clean = item.trim().normalize("NFC");
    if (clean.length > 0) out.push(clean);
  }
  return out;
}

function sanitizePropertyValue(input: PropertyValue): PropertyValue {
  switch (input.type) {
    case "text":
      return { type: "text", value: input.value.normalize("NFC") };
    case "number":
      return { type: "number", value: input.value !== null && Number.isFinite(input.value) ? input.value : null };
    case "checkbox":
      return { type: "checkbox", value: input.value };
    case "date":
      return { type: "date", value: input.value !== null && isValidIsoDate(input.value) ? input.value : null };
    case "list":
      return { type: "list", value: sanitizeList(input.value) };
    case "tags":
      return { type: "tags", value: sanitizeTags(input.value) };
    case "page":
      return { type: "page", value: input.value !== null && input.value.trim().length > 0 ? input.value.trim() : null };
  }
}

function parsePropertyValue(raw: unknown): PropertyValue | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const type = Reflect.get(raw, "type");
  const value = Reflect.get(raw, "value");
  switch (type) {
    case "text":
      return typeof value === "string" ? { type: "text", value: value.normalize("NFC") } : undefined;
    case "number":
      return value === null || (typeof value === "number" && Number.isFinite(value))
        ? { type: "number", value }
        : undefined;
    case "checkbox":
      return typeof value === "boolean" ? { type: "checkbox", value } : undefined;
    case "date":
      return value === null || (typeof value === "string" && isValidIsoDate(value))
        ? { type: "date", value }
        : undefined;
    case "list":
      return Array.isArray(value) && value.every((v): v is string => typeof v === "string")
        ? { type: "list", value: sanitizeList(value) }
        : undefined;
    case "tags":
      return Array.isArray(value) && value.every((v): v is string => typeof v === "string")
        ? { type: "tags", value: sanitizeTags(value) }
        : undefined;
    case "page":
      return value === null || (typeof value === "string" && value.trim().length > 0)
        ? { type: "page", value: value === null ? null : value.trim() }
        : undefined;
    default:
      return undefined;
  }
}

function propertyValuesEqual(a: PropertyValue | undefined, b: PropertyValue): boolean {
  if (a === undefined || a.type !== b.type) return false;
  if ((a.type === "list" && b.type === "list") || (a.type === "tags" && b.type === "tags")) {
    return a.value.length === b.value.length && a.value.every((v, i) => v === b.value[i]);
  }
  return a.value === b.value;
}

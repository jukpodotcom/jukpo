// Finds each comment thread's span in a Page body and draws it as decorations over the text. A span is found by the
// Yjs relative positions its anchor holds, or, once those no longer point at text, by its quoted words and their
// context; either way nothing here ever changes the body or its Yjs document, so commenting never edits a Page.
import { decodeBase64, encodeBase64 } from "@jukpo/core";
import { isCommentAnchor, maxAnchorQuoteLength, type CommentAnchor, type CommentStatus } from "@jukpo/core/comments";
import { Extension, type Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import {
  absolutePositionToRelativePosition,
  isMisresolvedTextPosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from "@tiptap/y-tiptap";
import * as Y from "yjs";

/** Where a span starts and stops in a body. */
export type Span = { readonly from: number; readonly to: number };

/** A thread's span as found in the body now; `via` says whether Yjs found it or its quoted words did. */
export type ResolvedSpan = {
  readonly threadId: string;
  readonly from: number;
  readonly to: number;
  readonly status: CommentStatus;
  readonly via: "yjs" | "quote";
};

/** A span and how it was found. */
export type Located = Span & Pick<ResolvedSpan, "via">;

/** What the editor needs of a thread to draw its span. */
export type AnchoredThread = { readonly id: string; readonly anchor: CommentAnchor; readonly status: CommentStatus };

/** The threads to draw, the one being looked at, and the anchor of a new comment being written, if any. */
export type ShownComments = {
  readonly threads: readonly AnchoredThread[];
  readonly activeThreadId: string | undefined;
  readonly draft: CommentAnchor | undefined;
};

/** Characters of context kept either side of a quote, well inside what the anchor codec allows. */
const contextLength = 80;

type SyncState = NonNullable<ReturnType<typeof ySyncPluginKey.getState>>;

/**
 * The selection a comment could be written on: any text, in code or a read-only Page too, but not a Table's cell
 * selection, a selection of nothing but blank space, or more words than an anchor can quote whole.
 */
export function commentableSelection(editor: Editor): Span | undefined {
  const { selection, doc } = editor.state;
  if (selection.empty || selection instanceof CellSelection) return undefined;
  const { from, to } = selection;
  return quotable(doc.textBetween(from, to, "\n")) ? { from, to } : undefined;
}

// A quote kept whole is what lets every Device check restored words against it, such as after Undo.
const quotable = (text: string): boolean => text.trim().length > 0 && text.length <= maxAnchorQuoteLength;

/** An anchor for `from`–`to` in `state`'s shared body; undefined when the span holds no text or nothing is shared. */
export function captureCommentAnchor(state: EditorState, from: number, to: number): CommentAnchor | undefined {
  const sync = sharedBody(state);
  const { doc } = state;
  if (sync === undefined || from < 0 || to > doc.content.size || from >= to) return undefined;
  const quote = doc.textBetween(from, to, "\n");
  if (!quotable(quote)) return undefined;
  const anchor = {
    fromRel: positionAt(sync, from, 0),
    toRel: positionAt(sync, to, -1),
    prefix: lastChars(doc.textBetween(0, from, "\n"), contextLength),
    quote,
    suffix: firstChars(doc.textBetween(to, doc.content.size, "\n"), contextLength),
  };
  return isCommentAnchor(anchor) ? anchor : undefined;
}

/**
 * Where `anchor`'s span is in `state`'s body: where its Yjs positions now point, or by its quoted words when those
 * positions come from another history or a block whose surrounding context stayed intact; null once its text is gone.
 */
export function resolveCommentAnchor(state: EditorState, anchor: CommentAnchor): Located | null {
  const shared = sharedSpan(state, anchor);
  if (shared.kind === "found") return { ...shared.span, via: "yjs" };
  if (shared.kind === "deleted") return null;
  const body = bodyText(state.doc);
  const quoted = shared.kind === "deleted-block" ? strictQuotedSpan(body, anchor) : quotedSpan(body, anchor);
  if (quoted !== undefined) return { ...quoted, via: "quote" };
  return shared.kind === "deleted-block" && shared.survivor !== undefined ? { ...shared.survivor, via: "yjs" } : null;
}

// A new Page's first empty line is the editor's own until the first edit stores it, so Yjs cannot point into it yet.
function sharedBody(state: EditorState): SyncState | undefined {
  const sync = ySyncPluginKey.getState(state);
  return sync !== undefined && sync.binding.type.length > 0 ? sync : undefined;
}

// `fromRel` uses `assoc = 0` (the span's first character) and `toRel` uses `assoc = -1` (its last character), so
// typing before or after the span stays outside, typing inside stays inside, and deleted endpoints are handled by
// `sharedSpan` for replacements, splits, and synced Undo.
function positionAt(sync: SyncState, pos: number, assoc: 0 | -1): string {
  const before = absolutePositionToRelativePosition(pos, sync.type, sync.binding.mapping);
  const at = Y.createAbsolutePositionFromRelativePosition(before, sync.doc);
  const relative = at === null ? before : Y.createRelativePositionFromTypeIndex(at.type, at.index, assoc);
  return encodeBase64(Y.encodeRelativePosition(relative));
}

type SharedAnchor =
  | { readonly kind: "found"; readonly span: Span }
  | { readonly kind: "deleted" }
  // `survivor` is the part of a span across blocks still held by its live endpoint, once the other endpoint's block
  // is gone.
  | { readonly kind: "deleted-block"; readonly survivor?: Span }
  | { readonly kind: "unknown" };

function sharedSpan(state: EditorState, anchor: CommentAnchor): SharedAnchor {
  const sync = sharedBody(state);
  if (sync === undefined) return { kind: "unknown" };
  const fromRel = decodeRelative(anchor.fromRel);
  const toRel = decodeRelative(anchor.toRel);
  if (fromRel === undefined || toRel === undefined) return { kind: "unknown" };
  const fromKnown = isKnownInDoc(sync.doc, fromRel);
  const toKnown = isKnownInDoc(sync.doc, toRel);
  if (!fromKnown && !toKnown) return { kind: "unknown" };
  const from = resolveRelative(sync, fromRel);
  const to = resolveRelative(sync, toRel);
  const fromDeleted = isItemDeleted(sync.doc, fromRel);
  const toDeleted = isItemDeleted(sync.doc, toRel);
  if (from === undefined || to === undefined) {
    const survivor =
      from !== undefined && !fromDeleted
        ? survivingFrom(state.doc, from, anchor.quote)
        : to !== undefined && !toDeleted
          ? survivingTo(state.doc, to, anchor.quote)
          : undefined;
    return { kind: "deleted-block", survivor: survivor && holdsText(state.doc, survivor) ? survivor : undefined };
  }
  if (from < to && !fromDeleted && !toDeleted) {
    return holdsText(state.doc, { from, to }) ? { kind: "found", span: { from, to } } : { kind: "deleted" };
  }
  return recoverEditedSpan(state.doc, from, to, fromDeleted, toDeleted, anchor);
}

// From a live start, the rest of its block and then each following block whose whole text is the next stretch of
// the quote; the block that held the erased end is not among them.
function survivingFrom(doc: Node, from: number, quote: string): Span | undefined {
  const $from = doc.resolve(from);
  if (!$from.parent.isTextblock) return undefined;
  let to = $from.end();
  let offset = doc.textBetween(from, to, "\n").length;
  if (!quote.startsWith(doc.textBetween(from, to, "\n"))) return { from, to };
  for (let next = nextTextblockAfter(doc, to + 1); next !== undefined; next = nextTextblockAfter(doc, to + 1)) {
    const text = next.node.textBetween(0, next.node.content.size, "\n");
    if (quote.slice(offset, offset + text.length + 2) !== `\n${text}\n`) break;
    to = next.start + next.node.content.size;
    offset += text.length + 1;
  }
  return { from, to };
}

// The mirror of `survivingFrom` for a live end, walking back through the blocks before it.
function survivingTo(doc: Node, to: number, quote: string): Span | undefined {
  const $to = doc.resolve(to);
  if (!$to.parent.isTextblock) return undefined;
  let from = $to.start();
  const last = doc.textBetween(from, to, "\n");
  if (!quote.endsWith(last)) return { from, to };
  let end = quote.length - last.length;
  for (let previous = previousTextblockBefore(doc, from - 1); previous !== undefined;) {
    const text = previous.node.textBetween(0, previous.node.content.size, "\n");
    if (end < text.length + 2 || quote.slice(end - text.length - 2, end) !== `\n${text}\n`) break;
    from = previous.start;
    end -= text.length + 1;
    previous = previousTextblockBefore(doc, from - 1);
  }
  return { from, to };
}

function previousTextblockBefore(doc: Node, beforePos: number): { node: Node; start: number } | undefined {
  let found: { node: Node; start: number } | undefined;
  doc.nodesBetween(0, Math.max(0, beforePos), (node, pos) => {
    if (node.isTextblock && pos + node.nodeSize <= beforePos) found = { node, start: pos + 1 };
    return !node.isTextblock;
  });
  return found;
}

// A Yjs item deleted and garbage-collected on another Device still leaves its (client, clock) in the store's state
// vector, distinguishing an erased block in this Page from an anchor imported from another Yjs history.
function isKnownInDoc(doc: Y.Doc, relative: Y.RelativePosition): boolean {
  const id = relative.item ?? relative.type;
  if (id !== null) return id.clock < Y.getState(doc.store, id.client);
  return relative.tname !== null && doc.share.has(relative.tname);
}

function isItemDeleted(doc: Y.Doc, relative: Y.RelativePosition): boolean {
  const id = relative.item;
  if (id === null || id.clock >= Y.getState(doc.store, id.client)) return false;
  try {
    const item = Y.getItem(doc.store, id);
    return item instanceof Y.GC || item.deleted;
  } catch {
    return true;
  }
}

const lineBefore = (prefix: string): string => prefix.slice(prefix.lastIndexOf("\n") + 1);
const lineAfter = (suffix: string): string => {
  const nl = suffix.indexOf("\n");
  return nl < 0 ? suffix : suffix.slice(0, nl);
};

// Recovers a span whose Yjs endpoint(s) were deleted in place: `LastLine` reusing the last paragraph on Turn into
// Heading, Enter splitting before or inside the highlight, in-place word replacement, or synced Undo.
function recoverEditedSpan(
  doc: Node,
  rawFrom: number,
  rawTo: number,
  fromDeleted: boolean,
  toDeleted: boolean,
  anchor: CommentAnchor,
): SharedAnchor {
  if (rawFrom >= rawTo && isEmptyTrailingParagraph(doc, rawFrom)) return { kind: "deleted-block" };
  if (rawFrom >= rawTo) {
    const restored = fromDeleted && toDeleted ? restoredAround(doc, rawFrom, anchor.quote) : undefined;
    if (restored !== undefined) return { kind: "found", span: restored };
    const split = recoverSplitAfter(doc, rawFrom, anchor);
    if (split !== undefined) return { kind: "found", span: split };
  }
  if (rawFrom < rawTo && toDeleted) {
    const across = recoverSplitInside(doc, rawFrom, rawTo, anchor);
    if (across !== undefined) return { kind: "found", span: across };
  }
  const replaced = recoverInBlock(doc, rawFrom, rawTo, fromDeleted, toDeleted, anchor);
  return replaced !== undefined && holdsText(doc, replaced) ? { kind: "found", span: replaced } : { kind: "deleted" };
}

// Undo puts erased words back as new Yjs items, and a Device that did not undo sees the old endpoints collapse on
// either side of them, so the exact quote is looked for right before and right after where the span was.
function restoredAround(doc: Node, pos: number, quote: string): Span | undefined {
  if (quote.includes("\n") || pos < 0 || pos > doc.content.size) return undefined;
  const $pos = doc.resolve(pos);
  if (!$pos.parent.isTextblock) return undefined;
  const block = $pos.parent;
  const blockStart = $pos.start();
  const text = block.textBetween(0, block.content.size, "\n");
  const offset = doc.textBetween(blockStart, pos, "\n").length;
  for (const start of [offset - quote.length, offset]) {
    if (start < 0 || text.slice(start, start + quote.length) !== quote) continue;
    return {
      from: posAtBlockTextOffset(block, blockStart, start),
      to: posAtBlockTextOffset(block, blockStart, start + quote.length),
    };
  }
  return undefined;
}

function isEmptyTrailingParagraph(doc: Node, pos: number): boolean {
  if (pos < 0 || pos > doc.content.size) return false;
  const $pos = doc.resolve(pos);
  return (
    $pos.depth === 1 &&
    $pos.parent.type.name === "paragraph" &&
    $pos.parent.content.size === 0 &&
    $pos.parent === doc.lastChild
  );
}

function nextTextblockAfter(doc: Node, afterPos: number): { node: Node; start: number } | undefined {
  let found: { node: Node; start: number } | undefined;
  doc.nodesBetween(afterPos, doc.content.size, (node, pos) => {
    if (found !== undefined) return false;
    if (pos >= afterPos && node.isTextblock) {
      found = { node, start: pos + 1 };
      return false;
    }
    return true;
  });
  return found;
}

function posAtBlockTextOffset(block: Node, blockStart: number, textOffset: number): number {
  let seen = 0;
  let result = blockStart + block.content.size;
  block.forEach((child, offset) => {
    if (seen > textOffset) return;
    const text = child.isText ? (child.text ?? "") : child.isLeaf ? (child.type.spec.leafText?.(child) ?? "") : "";
    const next = seen + text.length;
    if (textOffset <= next) {
      result = child.isText ? blockStart + offset + (textOffset - seen) : blockStart + offset + child.nodeSize;
      seen = textOffset + 1;
    } else {
      seen = next;
    }
  });
  return result;
}

// Pressing Enter before commented words keeps the first half in the old Yjs paragraph and moves the tail into a new
// paragraph; rejoining across that single split line break matches the original prefix, quote, and suffix verbatim.
function recoverSplitAfter(doc: Node, pos: number, anchor: CommentAnchor): Span | undefined {
  if (pos < 0 || pos > doc.content.size || anchor.quote.trim() === "") return undefined;
  const $pos = doc.resolve(pos);
  if (!$pos.parent.isTextblock || $pos.parentOffset !== $pos.parent.content.size) return undefined;
  const next = nextTextblockAfter(doc, $pos.after());
  if (next === undefined) return undefined;
  const beforeSplit = doc.textBetween(0, pos, "\n");
  const nextText = next.node.textBetween(0, next.node.content.size, "\n");
  const afterNext = doc.textBetween(next.start + next.node.content.size, doc.content.size, "\n");
  let match: Span | undefined;
  for (let at = nextText.indexOf(anchor.quote); at >= 0; at = nextText.indexOf(anchor.quote, at + 1)) {
    const end = at + anchor.quote.length;
    const recombinedBefore = `${beforeSplit}${nextText.slice(0, at)}`;
    const tailAfter = afterNext === "" ? nextText.slice(end) : `${nextText.slice(end)}\n${afterNext}`;
    if (!matchesFullBefore(recombinedBefore, recombinedBefore.length, anchor.prefix)) continue;
    if (!matchesFullAfter(tailAfter, 0, anchor.suffix)) continue;
    const span: Span = {
      from: posAtBlockTextOffset(next.node, next.start, at),
      to: posAtBlockTextOffset(next.node, next.start, end),
    };
    if (match !== undefined) return undefined;
    match = span;
  }
  return match;
}

// Pressing Enter inside commented words splits the tail of the quote into the next block.
function recoverSplitInside(doc: Node, from: number, to: number, anchor: CommentAnchor): Span | undefined {
  if (to < 0 || to > doc.content.size) return undefined;
  const $to = doc.resolve(to);
  if (!$to.parent.isTextblock || $to.parentOffset !== $to.parent.content.size) return undefined;
  const headText = doc.textBetween(from, to, "\n");
  if (headText.length === 0 || headText.length >= anchor.quote.length || !anchor.quote.startsWith(headText)) {
    return undefined;
  }
  const restQuote = anchor.quote.slice(headText.length);
  const next = nextTextblockAfter(doc, $to.after());
  if (next === undefined) return undefined;
  const nextText = next.node.textBetween(0, next.node.content.size, "\n");
  if (!nextText.startsWith(restQuote)) return undefined;
  // A split leaves everything after the quote as it was, so a paragraph that only began with the same words fails.
  const end = posAtBlockTextOffset(next.node, next.start, restQuote.length);
  if (!matchesFullAfter(doc.textBetween(end, doc.content.size, "\n"), 0, anchor.suffix)) return undefined;
  return { from, to: end };
}

function longestPrefixSuffixOverlap(beforeText: string, wantedPrefix: string): number {
  const max = Math.min(beforeText.length, wantedPrefix.length);
  for (let len = max; len > 0; len--) {
    if (beforeText.endsWith(wantedPrefix.slice(0, len))) return len;
  }
  return 0;
}

function recoverInBlock(
  doc: Node,
  rawFrom: number,
  rawTo: number,
  fromDeleted: boolean,
  toDeleted: boolean,
  anchor: CommentAnchor,
): Span | undefined {
  const endPos = Math.max(rawFrom, rawTo);
  if (rawFrom < 0 || endPos < 0 || rawFrom > doc.content.size || endPos > doc.content.size) return undefined;
  const $end = doc.resolve(endPos);
  if (!$end.parent.isTextblock) return undefined;
  const sameBlock = rawFrom >= rawTo || doc.resolve(rawFrom).sameParent($end);
  if (!sameBlock && !toDeleted) return { from: rawFrom, to: rawTo };
  const block = $end.parent;
  const blockStart = $end.start();
  const blockText = block.textBetween(0, block.content.size, "\n");
  let startOffset = sameBlock ? doc.textBetween(blockStart, Math.min(rawFrom, endPos), "\n").length : 0;
  let endOffset = doc.textBetween(blockStart, endPos, "\n").length;
  if (sameBlock && fromDeleted && rawFrom >= rawTo) {
    const beforeText = blockText.slice(0, startOffset);
    const wantedPrefix = lineBefore(anchor.prefix);
    if (wantedPrefix !== "" && !beforeText.endsWith(wantedPrefix)) {
      const overlap = longestPrefixSuffixOverlap(beforeText, wantedPrefix);
      const missing = wantedPrefix.slice(overlap);
      if (missing !== "" && blockText.slice(startOffset).startsWith(missing)) {
        startOffset += missing.length;
        endOffset = startOffset;
      }
    }
  }
  if (toDeleted) {
    const tail = blockText.slice(endOffset);
    const wantedSuffix = lineAfter(anchor.suffix);
    if (wantedSuffix === "") {
      // Nothing followed the span, so only the rest of a retyped word joins it, never words added after it.
      endOffset += /^[\p{L}\p{N}]+/u.exec(tail)?.[0].length ?? 0;
    } else {
      // Only a retyped end of the last word lies between the span and its old suffix, never words added after it.
      const needle = wantedSuffix.slice(0, Math.min(wantedSuffix.length, strictContextLength));
      const at = tail.indexOf(needle);
      if (at > 0 && /^[\p{L}\p{N}]+$/u.test(tail.slice(0, at))) endOffset += at;
    }
  } else if (sameBlock && fromDeleted && rawTo - rawFrom === 1 && !/^[\p{L}\p{N}]/u.test(lineAfter(anchor.suffix))) {
    // When typing a replacement over a whole word shares its last letter (such as replacing "the whole" with
    // "everyone"), `fast-diff` keeps that single trailing character alive and appends the rest of the new word.
    const wordTail = /^[\p{L}\p{N}]+/u.exec(blockText.slice(endOffset))?.[0] ?? "";
    endOffset += wordTail.length;
  }
  if (sameBlock && startOffset >= endOffset) return undefined;
  const from =
    !sameBlock || (rawFrom < rawTo && !fromDeleted) ? rawFrom : posAtBlockTextOffset(block, blockStart, startOffset);
  const to = posAtBlockTextOffset(block, blockStart, endOffset);
  if (from >= to) return undefined;
  // Once every character of the span was erased, Yjs cannot tell a later insertion at that spot from a replacement,
  // so only the original words coming back (such as a synced Undo) revive the thread.
  if (rawFrom >= rawTo && doc.textBetween(from, to, "\n") !== anchor.quote) return undefined;
  return { from, to };
}

// Another Device's anchor is only as sound as its record, so bytes Yjs cannot read stay unknown rather than throw.
function decodeRelative(encoded: string): Y.RelativePosition | undefined {
  const bytes = decodeBase64(encoded);
  if (bytes === undefined) return undefined;
  try {
    return Y.decodeRelativePosition(bytes);
  } catch {
    return undefined;
  }
}

function resolveRelative(sync: SyncState, relative: Y.RelativePosition): number | undefined {
  try {
    const pos = relativePositionToAbsolutePosition(sync.doc, sync.type, relative, sync.binding.mapping);
    return pos === null || isMisresolvedTextPosition(sync.doc, relative, pos) ? undefined : pos;
  } catch {
    return undefined;
  }
}

const holdsText = (doc: Node, { from, to }: Span): boolean =>
  from >= 0 && from < to && to <= doc.content.size && doc.textBetween(from, to, "\n").trim().length > 0;

/** The body as `doc.textBetween(0, size, "\n")` reads it, with where each of its characters starts and ends. */
type BodyText = { text: string; starts: number[]; ends: number[] };

// Mirrors ProseMirror's `textBetween`, so a quote taken with it is found again here; a line break between Blocks has
// no position of its own (-1), and a leaf such as a Page link spans its whole node.
function bodyText(doc: Node): BodyText {
  const body: BodyText = { text: "", starts: [], ends: [] };
  const add = (text: string, start: number, end: number) => {
    body.text += text;
    for (let index = 0; index < text.length; index++) {
      body.starts.push(start);
      body.ends.push(end);
    }
  };
  let first = true;
  doc.nodesBetween(0, doc.content.size, (node, pos) => {
    const shown = node.isText ? (node.text ?? "") : node.isLeaf ? (node.type.spec.leafText?.(node) ?? "") : "";
    if (node.isBlock && ((node.isLeaf && shown !== "") || node.isTextblock)) {
      if (first) first = false;
      else add("\n", -1, -1);
    }
    if (!node.isText) add(shown, pos, pos + node.nodeSize);
    else for (let index = 0; index < shown.length; index++) add(shown.charAt(index), pos + index, pos + index + 1);
  });
  return body;
}

const strictContextLength = 16;

// `LastLine` appends an empty trailing paragraph when the last block turns into a heading, adding one trailing "\n".
const stripTrailingEmptyLine = (text: string): string => (text.endsWith("\n") ? text.slice(0, -1) : text);

function matchesFullBefore(text: string, at: number, prefix: string): boolean {
  if (prefix.length < contextLength) return text.slice(0, at) === prefix;
  return at >= prefix.length && text.slice(at - prefix.length, at) === prefix;
}

function matchesFullAfter(text: string, end: number, suffix: string): boolean {
  if (suffix.length < contextLength) {
    const rest = text.slice(end);
    return rest === suffix || (!suffix.endsWith("\n") && stripTrailingEmptyLine(rest) === suffix);
  }
  return text.slice(end, end + suffix.length) === suffix;
}

// When a block's Yjs node was replaced (such as turning a paragraph into a heading) rather than erased, its words and
// the context on both sides stay as they were; anything less could be a surviving duplicate, so the thread detaches.
function strictQuotedSpan(body: BodyText, { prefix, quote, suffix }: CommentAnchor): Span | undefined {
  if (quote.trim() === "") return undefined;
  // Context wholly inside one long line is no evidence of which of two identical lines this is.
  const hasLocation =
    prefix.length < contextLength || suffix.length < contextLength || prefix.includes("\n") || suffix.includes("\n");
  if (!hasLocation) return undefined;
  let match: Span | undefined;
  for (let at = body.text.indexOf(quote); at >= 0; at = body.text.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    if (!matchesFullBefore(body.text, at, prefix) || !matchesFullAfter(body.text, end, suffix)) continue;
    const span = spanOf(body, at, end);
    if (span === undefined) continue;
    if (match !== undefined) return undefined;
    match = span;
  }
  return match;
}

function quotedSpan(body: BodyText, { prefix, quote, suffix }: CommentAnchor): Span | undefined {
  if (quote.trim() === "") return undefined;
  let best: { at: number; score: number } | undefined;
  for (let at = body.text.indexOf(quote); at >= 0; at = body.text.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    const before = sharedTail(body.text.slice(Math.max(0, at - prefix.length), at), prefix);
    const after = sharedHead(body.text.slice(end, end + suffix.length), suffix);
    if (best === undefined || before + after > best.score) best = { at, score: before + after };
  }
  return best === undefined ? undefined : spanOf(body, best.at, best.at + quote.length);
}

function spanOf({ starts, ends }: BodyText, start: number, end: number): Span | undefined {
  const first = starts.slice(start, end).find((pos) => pos >= 0);
  const last = ends.slice(start, end).findLast((pos) => pos >= 0);
  return first === undefined || last === undefined || first >= last ? undefined : { from: first, to: last };
}

function sharedTail(a: string, b: string): number {
  let count = 0;
  while (count < a.length && count < b.length && a[a.length - 1 - count] === b[b.length - 1 - count]) count++;
  return count;
}

function sharedHead(a: string, b: string): number {
  let count = 0;
  while (count < a.length && count < b.length && a[count] === b[count]) count++;
  return count;
}

// Anchor text must be well-formed UTF-16 without NUL, so a cut never splits a surrogate pair.
const firstChars = (text: string, max: number): string =>
  text
    .replaceAll("\0", "")
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, "")
    .toWellFormed();

const lastChars = (text: string, max: number): string =>
  text
    .replaceAll("\0", "")
    .slice(-max)
    .replace(/^[\uDC00-\uDFFF]/, "")
    .toWellFormed();

// What is shown plus the span the draft has followed since it was first drawn.
type Drawable = ShownComments & { readonly draftSpan: Span | undefined };

type Anchoring = Drawable & {
  readonly resolved: ReadonlyMap<string, ResolvedSpan>;
  readonly drawn: DecorationSet;
};

const key = new PluginKey<Anchoring>("commentAnchors");

function anchor(state: EditorState, shown: Drawable, locate: (thread: AnchoredThread) => Located | null): Anchoring {
  const resolved = new Map<string, ResolvedSpan>();
  for (const thread of shown.threads) {
    const span = locate(thread);
    if (span !== null) resolved.set(thread.id, { threadId: thread.id, status: thread.status, ...span });
  }
  const decorations: Decoration[] = [];
  for (const span of resolved.values()) {
    const active = span.threadId === shown.activeThreadId;
    if (span.status === "resolved" && !active) continue;
    const classes = [
      "comment-highlight",
      ...(span.status === "resolved" ? ["resolved"] : []),
      ...(active ? ["active"] : []),
    ];
    // Its own element, so overlapping spans nest rather than merge and each keeps its thread.
    const attrs = { nodeName: "span", class: classes.join(" "), "data-comment-thread": span.threadId };
    decorations.push(Decoration.inline(span.from, span.to, attrs));
  }
  const { threads, activeThreadId, draft, draftSpan } = shown;
  if (draftSpan !== undefined && draftSpan.from < draftSpan.to && draftSpan.to <= state.doc.content.size) {
    decorations.push(Decoration.inline(draftSpan.from, draftSpan.to, { nodeName: "span", class: "comment-draft" }));
  }
  return { threads, activeThreadId, draft, draftSpan, resolved, drawn: DecorationSet.create(state.doc, decorations) };
}

function locateDraft(state: EditorState, draft: CommentAnchor | undefined): Span | undefined {
  const located = draft === undefined ? null : resolveCommentAnchor(state, draft);
  return located === null ? undefined : { from: located.from, to: located.to };
}

const sameSpan = (a: Span | undefined, b: Span | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && a.from === b.from && a.to === b.to);

// Another Device's change, or a Yjs undo, reaches the editor already in the shared document, so Yjs places every span
// afresh; an edit made here reaches Yjs just after this transaction, so ProseMirror's mapping holds the spans until
// the plugin view reconciles them against Yjs in the same frame.
function follow(transaction: Transaction, anchoring: Anchoring, state: EditorState): Anchoring {
  const sync: unknown = transaction.getMeta(ySyncPluginKey);
  if (typeof sync === "object" && sync !== null && Reflect.get(sync, "isChangeOrigin") === true) {
    const draftSpan = locateDraft(state, anchoring.draft);
    return anchor(state, { ...anchoring, draftSpan }, (thread) => resolveCommentAnchor(state, thread.anchor));
  }
  const mappedDraft = anchoring.draftSpan === undefined ? undefined : mapped(transaction, anchoring.draftSpan);
  const draftSpan = mappedDraft !== undefined && holdsText(state.doc, mappedDraft) ? mappedDraft : undefined;
  return anchor(state, { ...anchoring, draftSpan }, (thread) => {
    const was = anchoring.resolved.get(thread.id);
    if (was === undefined) return null;
    const span = { ...mapped(transaction, was), via: was.via };
    return holdsText(state.doc, span) ? span : null;
  });
}

// Matches `positionAt`: words typed before `from` or after `to` stay outside, while edits inside stay with the span.
const mapped = (transaction: Transaction, { from, to }: Span): Span => ({
  from: transaction.mapping.map(from, 1),
  to: transaction.mapping.map(to, -1),
});

function sameResolved(a: ReadonlyMap<string, ResolvedSpan>, b: ReadonlyMap<string, ResolvedSpan>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, left] of a) {
    const right = b.get(id);
    if (right === undefined || left.from !== right.from || left.to !== right.to || left.via !== right.via) {
      return false;
    }
  }
  return true;
}

/** Draws what `showCommentAnchors` asks for over the body, following it as it changes; a click on a span opens it. */
export const CommentAnchors = Extension.create<{ onopen: (threadId: string) => void }>({
  name: "commentAnchors",
  addOptions: () => ({ onopen: () => {} }),
  addProseMirrorPlugins() {
    const { options } = this;
    const nothing: Drawable = { threads: [], activeThreadId: undefined, draft: undefined, draftSpan: undefined };
    return [
      new Plugin<Anchoring>({
        key,
        state: {
          init: (_, state) => anchor(state, nothing, () => null),
          apply: (transaction, anchoring, _, state) => {
            const asked: ShownComments | "reconcile" | undefined = transaction.getMeta(key);
            const locate = (thread: AnchoredThread) => resolveCommentAnchor(state, thread.anchor);
            if (asked === "reconcile") {
              return anchor(state, { ...anchoring, draftSpan: locateDraft(state, anchoring.draft) }, locate);
            }
            if (asked !== undefined) {
              // The same draft keeps the span it has followed through edits; a new one starts at its anchor.
              const draftSpan = asked.draft === anchoring.draft ? anchoring.draftSpan : locateDraft(state, asked.draft);
              return anchor(state, { ...asked, draftSpan }, locate);
            }
            return transaction.docChanged ? follow(transaction, anchoring, state) : anchoring;
          },
        },
        view() {
          let scheduled = false;
          return {
            update(view, prevState) {
              if (view.state.doc.eq(prevState.doc)) return;
              const current = key.getState(view.state);
              if (current === undefined || (current.threads.length === 0 && current.draft === undefined) || scheduled) {
                return;
              }
              scheduled = true;
              queueMicrotask(() => {
                scheduled = false;
                if (view.isDestroyed) return;
                const latest = key.getState(view.state);
                if (latest === undefined || (latest.threads.length === 0 && latest.draft === undefined)) return;
                const draftSpan = locateDraft(view.state, latest.draft);
                const fresh = anchor(view.state, { ...latest, draftSpan }, (thread) =>
                  resolveCommentAnchor(view.state, thread.anchor),
                );
                if (!sameResolved(latest.resolved, fresh.resolved) || !sameSpan(latest.draftSpan, draftSpan)) {
                  view.dispatch(view.state.tr.setMeta(key, "reconcile"));
                }
              });
            },
          };
        },
        props: {
          decorations: (state) => key.getState(state)?.drawn,
          handleClick: (view, pos, event) => {
            if (
              !(event.target instanceof Element) ||
              event.target.closest(".comment-highlight") === null ||
              event.target.closest("a[href], button, input") !== null
            ) {
              return false;
            }
            const threadId = commentThreadAt(view.state, pos, hitThreadsAt(event.target, view.dom));
            if (threadId === undefined) return false;
            options.onopen(threadId);
            return false;
          },
        },
      }),
    ];
  },
});

/** Draws `shown`'s spans in place of whatever was drawn before. */
export function showCommentAnchors(view: EditorView, shown: ShownComments): void {
  view.dispatch(view.state.tr.setMeta(key, shown));
}

/** Each drawn thread's span as last found, by thread ID; a thread whose text is gone has none. */
export function resolvedCommentsIn(state: EditorState): ReadonlyMap<string, ResolvedSpan> {
  return key.getState(state)?.resolved ?? new Map();
}

/** The span a new comment is being written on, following edits made since. */
export function commentDraftIn(state: EditorState): Span | undefined {
  return key.getState(state)?.draftSpan;
}

function hitThreadsAt(target: Element, root: Element): ReadonlySet<string> {
  const hits = new Set<string>();
  for (let node: Element | null = target; node !== null && node !== root; node = node.parentElement) {
    const id = node.getAttribute("data-comment-thread");
    if (id !== null) hits.add(id);
  }
  return hits;
}

/**
 * The thread a click at `pos` means: the narrowest visible span holding it, open threads before a resolved one, and a
 * span starting at or containing `pos` (`from <= pos < to`) before an adjacent span ending there (`to === pos`). When
 * `only` is given from the clicked DOM elements, spans outside that set are ignored.
 */
export function commentThreadAt(state: EditorState, pos: number, only?: ReadonlySet<string>): string | undefined {
  const anchoring = key.getState(state);
  if (anchoring === undefined) return undefined;
  const visible = [...anchoring.resolved.values()].filter(
    (span) =>
      span.from <= pos &&
      pos <= span.to &&
      (only === undefined || only.has(span.threadId)) &&
      (span.status === "open" || span.threadId === anchoring.activeThreadId),
  );
  const rank = (span: ResolvedSpan) => (span.status === "open" ? 0 : 1);
  const boundary = (span: ResolvedSpan) => (span.from <= pos && pos < span.to ? 0 : 1);
  return visible.toSorted(
    (a, b) => rank(a) - rank(b) || boundary(a) - boundary(b) || a.to - a.from - (b.to - b.from),
  )[0]?.threadId;
}

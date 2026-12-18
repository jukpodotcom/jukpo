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

/** The threads to draw, the one being looked at, and the span/anchor a new comment is being written on, if any. */
export type ShownComments = {
  readonly threads: readonly AnchoredThread[];
  readonly activeThreadId: string | undefined;
  readonly draftRange: Span | undefined;
  readonly draftAnchor?: CommentAnchor;
};

/** Characters of context kept either side of a quote, well inside what the anchor codec allows. */
const contextLength = 80;

type SyncState = NonNullable<ReturnType<typeof ySyncPluginKey.getState>>;

/**
 * The selection a comment could be written on: any text, in code or a read-only Page too, but not a Table's cell
 * selection or a selection of nothing but blank space.
 */
export function commentableSelection(editor: Editor): Span | undefined {
  const { selection, doc } = editor.state;
  if (selection.empty || selection instanceof CellSelection) return undefined;
  const { from, to } = selection;
  return doc.textBetween(from, to, "\n").trim().length > 0 ? { from, to } : undefined;
}

/** An anchor for `from`–`to` in `state`'s shared body; undefined when the span holds no text or nothing is shared. */
export function captureCommentAnchor(state: EditorState, from: number, to: number): CommentAnchor | undefined {
  const sync = sharedBody(state);
  const { doc } = state;
  if (sync === undefined || from < 0 || to > doc.content.size || from >= to) return undefined;
  const anchor = {
    fromRel: positionAt(sync, from, 0),
    toRel: positionAt(sync, to, -1),
    prefix: lastChars(doc.textBetween(0, from, "\n"), contextLength),
    quote: firstChars(doc.textBetween(from, to, "\n"), maxAnchorQuoteLength),
    suffix: firstChars(doc.textBetween(to, doc.content.size, "\n"), contextLength),
  };
  return anchor.quote.trim().length > 0 && isCommentAnchor(anchor) ? anchor : undefined;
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
  return quoted === undefined ? null : { ...quoted, via: "quote" };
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
  | { readonly kind: "deleted-block" }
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
  if (from === undefined || to === undefined) return { kind: "deleted-block" };
  const fromDeleted = isItemDeleted(sync.doc, fromRel);
  const toDeleted = isItemDeleted(sync.doc, toRel);
  if (from < to && !fromDeleted && !toDeleted) {
    return holdsText(state.doc, { from, to }) ? { kind: "found", span: { from, to } } : { kind: "deleted" };
  }
  return recoverEditedSpan(state.doc, from, to, fromDeleted, toDeleted, anchor);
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
  const expectedAfter = lineAfter(anchor.suffix);
  const afterRest = nextText.slice(restQuote.length);
  if (expectedAfter === "" ? afterRest !== "" : !afterRest.startsWith(expectedAfter)) return undefined;
  return { from, to: posAtBlockTextOffset(next.node, next.start, restQuote.length) };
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
      if (tail.trim().length > 0) endOffset = blockText.length;
    } else {
      const needle = wantedSuffix.slice(0, Math.min(wantedSuffix.length, strictContextLength));
      const at = tail.indexOf(needle);
      if (at > 0) endOffset += at;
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

function matchesBeforeBlockNeighbor(text: string, at: number, prefix: string): boolean {
  const nl = prefix.lastIndexOf("\n");
  const blockStart = text.lastIndexOf("\n", at - 1) + 1;
  if (nl < 0) return prefix.length < contextLength ? blockStart === 0 : true;
  const prevBlocks = prefix.slice(0, nl + 1);
  return prefix.length < contextLength
    ? text.slice(0, blockStart) === prevBlocks
    : blockStart >= prevBlocks.length && text.slice(blockStart - prevBlocks.length, blockStart) === prevBlocks;
}

function matchesAfterBlockNeighbor(text: string, end: number, suffix: string): boolean {
  const nl = suffix.indexOf("\n");
  const nextNl = text.indexOf("\n", end);
  const blockEnd = nextNl < 0 ? text.length : nextNl;
  if (nl < 0) {
    if (suffix.length < contextLength) {
      const afterBlock = text.slice(blockEnd);
      return afterBlock === "" || afterBlock === "\n";
    }
    return true;
  }
  const nextBlocks = suffix.slice(nl);
  const afterBlock = text.slice(blockEnd);
  if (suffix.length < contextLength) {
    return afterBlock === nextBlocks || stripTrailingEmptyLine(afterBlock) === nextBlocks;
  }
  return afterBlock.startsWith(nextBlocks);
}

function matchesSameLineBefore(text: string, at: number, prefix: string): boolean {
  const blockStart = text.lastIndexOf("\n", at - 1) + 1;
  const beforeOnLine = text.slice(blockStart, at);
  const expected = lineBefore(prefix);
  const hasPrevBlock = blockStart > 0;
  return beforeOnLine === expected && (!prefix.includes("\n") || hasPrevBlock);
}

function matchesSameLineAfter(text: string, end: number, suffix: string): boolean {
  const nextNl = text.indexOf("\n", end);
  const blockEnd = nextNl < 0 ? text.length : nextNl;
  const afterOnLine = text.slice(end, blockEnd);
  const expected = lineAfter(suffix);
  const hasNextBlock = nextNl >= 0 && text.slice(nextNl + 1) !== "";
  return afterOnLine === expected && (!suffix.includes("\n") || hasNextBlock);
}

// When a block's Yjs node was replaced (such as turning a paragraph into a heading) rather than erased, its cross-block
// position and surrounding text stay intact: pass 1 matches quote + full context, pass 2 allows one edited side or
// neighboring block, and pass 3 follows an edited quote bracketed by exact before and after context.
function strictQuotedSpan(body: BodyText, { prefix, quote, suffix }: CommentAnchor): Span | undefined {
  if (quote.trim() === "") return undefined;
  // Without any cross-block or document-edge evidence, deleting one of two identical long blocks is indistinguishable
  // from keeping the other; leave the thread detached rather than jumping to a duplicate block.
  const hasLocation =
    prefix.length < contextLength || suffix.length < contextLength || prefix.includes("\n") || suffix.includes("\n");
  if (!hasLocation) return undefined;
  const uniqueQuote = (accept: (at: number, end: number) => boolean): Span | undefined => {
    let match: Span | undefined;
    for (let at = body.text.indexOf(quote); at >= 0; at = body.text.indexOf(quote, at + 1)) {
      const end = at + quote.length;
      if (!accept(at, end)) continue;
      const span = spanOf(body, at, end);
      if (span === undefined) continue;
      if (match !== undefined) return undefined;
      match = span;
    }
    return match;
  };

  // A neighboring block holding the same words may be the one that survived a deletion, so matching only this line
  // on that side is no evidence of which block this is.
  const nextLine = suffix.includes("\n") ? lineAfter(suffix.slice(suffix.indexOf("\n") + 1)) : undefined;
  const prevLine = prefix.includes("\n") ? lineBefore(prefix.slice(0, prefix.lastIndexOf("\n"))) : undefined;
  const twinAfter = nextLine?.includes(quote.slice(quote.lastIndexOf("\n") + 1)) === true;
  const twinBefore = prevLine?.includes(lineAfter(quote)) === true;

  const exact = uniqueQuote(
    (at, end) => matchesFullBefore(body.text, at, prefix) && matchesFullAfter(body.text, end, suffix),
  );
  if (exact !== undefined) return exact;

  const oneSideEdited = uniqueQuote(
    (at, end) =>
      (matchesFullBefore(body.text, at, prefix) &&
        (matchesAfterBlockNeighbor(body.text, end, suffix) ||
          (!twinAfter && matchesSameLineAfter(body.text, end, suffix)))) ||
      (matchesFullAfter(body.text, end, suffix) &&
        (matchesBeforeBlockNeighbor(body.text, at, prefix) ||
          (!twinBefore && matchesSameLineBefore(body.text, at, prefix)))),
  );
  if (oneSideEdited !== undefined) return oneSideEdited;

  return bracketedByContext(body, prefix, suffix);
}

function bracketedByContext(body: BodyText, prefix: string, suffix: string): Span | undefined {
  if (prefix === "" && suffix === "") return undefined;
  const starts: number[] = [];
  if (prefix.length < contextLength) {
    if (body.text.startsWith(prefix)) starts.push(prefix.length);
  } else {
    for (let at = body.text.indexOf(prefix); at >= 0; at = body.text.indexOf(prefix, at + 1)) {
      starts.push(at + prefix.length);
    }
  }
  // Every end the suffix allows, found once, so a line of repeated context costs one scan rather than one per start.
  const ends: number[] = [];
  if (suffix.length < contextLength) {
    for (const end of [body.text.length - suffix.length - 1, body.text.length - suffix.length]) {
      if (end >= 0 && matchesFullAfter(body.text, end, suffix)) ends.push(end);
    }
  } else {
    for (let end = body.text.indexOf(suffix); end >= 0; end = body.text.indexOf(suffix, end + 1)) ends.push(end);
  }
  let match: Span | undefined;
  for (const start of starts) {
    const nextNl = body.text.indexOf("\n", start);
    const lineEnd = nextNl < 0 ? body.text.length : nextNl;
    for (let index = firstAbove(ends, start); index < ends.length; index++) {
      const end = ends[index] ?? lineEnd + 1;
      if (end > lineEnd) break;
      if (body.text.slice(start, end).trim() === "") continue;
      const span = spanOf(body, start, end);
      if (span === undefined) continue;
      if (match !== undefined) return undefined;
      match = span;
    }
  }
  return match;
}

/** The index of the first of the ascending `values` above `floor`. */
function firstAbove(values: readonly number[], floor: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((values[mid] ?? Infinity) > floor) high = mid;
    else low = mid + 1;
  }
  return low;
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

type Anchoring = ShownComments & {
  readonly resolved: ReadonlyMap<string, ResolvedSpan>;
  readonly drawn: DecorationSet;
};

const key = new PluginKey<Anchoring>("commentAnchors");

function anchor(
  state: EditorState,
  shown: ShownComments,
  locate: (thread: AnchoredThread) => Located | null,
): Anchoring {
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
  const draft = shown.draftRange;
  if (draft !== undefined && draft.from < draft.to && draft.to <= state.doc.content.size) {
    decorations.push(Decoration.inline(draft.from, draft.to, { nodeName: "span", class: "comment-draft" }));
  }
  const { threads, activeThreadId, draftRange, draftAnchor } = shown;
  return {
    threads,
    activeThreadId,
    draftRange,
    draftAnchor,
    resolved,
    drawn: DecorationSet.create(state.doc, decorations),
  };
}

function resolveDraft(
  state: EditorState,
  draftAnchor: CommentAnchor | undefined,
  fallback: Span | undefined,
): Span | undefined {
  if (draftAnchor !== undefined) {
    const located = resolveCommentAnchor(state, draftAnchor);
    return located === null ? undefined : { from: located.from, to: located.to };
  }
  return fallback !== undefined && holdsText(state.doc, fallback) ? fallback : undefined;
}

const sameSpan = (a: Span | undefined, b: Span | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && a.from === b.from && a.to === b.to);

// Another Device's change, or a Yjs undo, reaches the editor already in the shared document, so Yjs places every span
// afresh; an edit made here reaches Yjs just after this transaction, so ProseMirror's mapping holds the spans until
// the plugin view reconciles them against Yjs in the same frame.
function follow(transaction: Transaction, anchoring: Anchoring, state: EditorState): Anchoring {
  const sync: unknown = transaction.getMeta(ySyncPluginKey);
  if (typeof sync === "object" && sync !== null && Reflect.get(sync, "isChangeOrigin") === true) {
    const nextDraft = resolveDraft(state, anchoring.draftAnchor, anchoring.draftRange);
    return anchor(state, { ...anchoring, draftRange: nextDraft }, (thread) =>
      resolveCommentAnchor(state, thread.anchor),
    );
  }
  const mappedDraft = anchoring.draftRange === undefined ? undefined : mapped(transaction, anchoring.draftRange);
  const nextDraft = mappedDraft !== undefined && holdsText(state.doc, mappedDraft) ? mappedDraft : undefined;
  return anchor(state, { ...anchoring, draftRange: nextDraft }, (thread) => {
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
    const nothing: ShownComments = { threads: [], activeThreadId: undefined, draftRange: undefined };
    return [
      new Plugin<Anchoring>({
        key,
        state: {
          init: (_, state) => anchor(state, nothing, () => null),
          apply: (transaction, anchoring, _, state) => {
            const asked: ShownComments | "reconcile" | undefined = transaction.getMeta(key);
            if (asked === "reconcile") {
              const draftRange = resolveDraft(state, anchoring.draftAnchor, anchoring.draftRange);
              return anchor(state, { ...anchoring, draftRange }, (thread) =>
                resolveCommentAnchor(state, thread.anchor),
              );
            }
            if (asked !== undefined) {
              return anchor(state, asked, (thread) => resolveCommentAnchor(state, thread.anchor));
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
              if (
                current === undefined ||
                (current.threads.length === 0 && current.draftAnchor === undefined) ||
                scheduled
              ) {
                return;
              }
              scheduled = true;
              queueMicrotask(() => {
                scheduled = false;
                if (view.isDestroyed) return;
                const latest = key.getState(view.state);
                if (latest === undefined || (latest.threads.length === 0 && latest.draftAnchor === undefined)) return;
                const freshDraft = resolveDraft(view.state, latest.draftAnchor, latest.draftRange);
                const fresh = anchor(view.state, { ...latest, draftRange: freshDraft }, (thread) =>
                  resolveCommentAnchor(view.state, thread.anchor),
                );
                if (!sameResolved(latest.resolved, fresh.resolved) || !sameSpan(latest.draftRange, freshDraft)) {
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
  return key.getState(state)?.draftRange;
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

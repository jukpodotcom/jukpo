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

/** The threads to draw, the one being looked at, and the span a new comment is being written on, if any. */
export type ShownComments = {
  readonly threads: readonly AnchoredThread[];
  readonly activeThreadId: string | undefined;
  readonly draftRange: Span | undefined;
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
    fromRel: startAt(sync, from),
    toRel: endAt(sync, to),
    prefix: lastChars(doc.textBetween(0, from, "\n"), contextLength),
    quote: firstChars(doc.textBetween(from, to, "\n"), maxAnchorQuoteLength),
    suffix: firstChars(doc.textBetween(to, doc.content.size, "\n"), contextLength),
  };
  return anchor.quote.trim().length > 0 && isCommentAnchor(anchor) ? anchor : undefined;
}

/**
 * Where `anchor`'s span is in `state`'s body: where its Yjs positions now point, or else the copy of its quote whose
 * context best matches, earliest first on a tie; null once its text is gone.
 */
export function resolveCommentAnchor(state: EditorState, anchor: CommentAnchor): Located | null {
  const shared = sharedSpan(state, anchor);
  if (shared !== undefined) return { ...shared, via: "yjs" };
  const quoted = quotedSpan(bodyText(state.doc), anchor);
  return quoted === undefined ? null : { ...quoted, via: "quote" };
}

// A new Page's first empty line is the editor's own until the first edit stores it, so Yjs cannot point into it yet.
function sharedBody(state: EditorState): SyncState | undefined {
  const sync = ySyncPluginKey.getState(state);
  return sync !== undefined && sync.binding.type.length > 0 ? sync : undefined;
}

// A span holds the characters it was taken on and any written between them, but not words written at either edge: its
// start sticks to its first character and its end to its last, as ProseMirror maps an edit made here (`follow`).
function startAt(sync: SyncState, pos: number): string {
  const before = absolutePositionToRelativePosition(pos, sync.type, sync.binding.mapping);
  const at = Y.createAbsolutePositionFromRelativePosition(before, sync.doc);
  const start = at === null ? before : Y.createRelativePositionFromTypeIndex(at.type, at.index, 0);
  return encodeBase64(Y.encodeRelativePosition(start));
}

function endAt(sync: SyncState, pos: number): string {
  return encodeBase64(
    Y.encodeRelativePosition(absolutePositionToRelativePosition(pos, sync.type, sync.binding.mapping)),
  );
}

function sharedSpan(state: EditorState, anchor: CommentAnchor): Span | undefined {
  const sync = sharedBody(state);
  if (sync === undefined) return undefined;
  const from = absoluteAt(sync, anchor.fromRel);
  const to = absoluteAt(sync, anchor.toRel);
  return from !== undefined && to !== undefined && holdsText(state.doc, { from, to }) ? { from, to } : undefined;
}

// Another Device's anchor is only as sound as its record, so bytes Yjs cannot read point nowhere rather than throw.
function absoluteAt(sync: SyncState, encoded: string): number | undefined {
  const bytes = decodeBase64(encoded);
  if (bytes === undefined) return undefined;
  try {
    const relative = Y.decodeRelativePosition(bytes);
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
  const { threads, activeThreadId, draftRange } = shown;
  return { threads, activeThreadId, draftRange, resolved, drawn: DecorationSet.create(state.doc, decorations) };
}

// Another Device's change, or a Yjs undo, reaches the editor already in the shared document, so Yjs places every span
// afresh; an edit made here reaches Yjs only after this transaction, so ProseMirror's own mapping follows it exactly.
function follow(transaction: Transaction, anchoring: Anchoring, state: EditorState): Anchoring {
  const draft = anchoring.draftRange;
  const shown = { ...anchoring, draftRange: draft && mapped(transaction, draft) };
  const sync: unknown = transaction.getMeta(ySyncPluginKey);
  if (typeof sync === "object" && sync !== null && Reflect.get(sync, "isChangeOrigin") === true) {
    return anchor(state, shown, (thread) => resolveCommentAnchor(state, thread.anchor));
  }
  let body: BodyText | undefined;
  return anchor(state, shown, (thread) => {
    const was = anchoring.resolved.get(thread.id);
    const span = was === undefined ? undefined : { ...mapped(transaction, was), via: was.via };
    if (span !== undefined && holdsText(state.doc, span)) return span;
    body ??= bodyText(state.doc);
    const quoted = quotedSpan(body, thread.anchor);
    return quoted === undefined ? null : { ...quoted, via: "quote" };
  });
}

// Words written at either edge of a span stay outside it, as they do in Yjs (`startAt`, `endAt`).
const mapped = (transaction: Transaction, { from, to }: Span): Span => ({
  from: transaction.mapping.map(from, 1),
  to: transaction.mapping.map(to, -1),
});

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
            const shown: ShownComments | undefined = transaction.getMeta(key);
            if (shown !== undefined)
              return anchor(state, shown, (thread) => resolveCommentAnchor(state, thread.anchor));
            return transaction.docChanged ? follow(transaction, anchoring, state) : anchoring;
          },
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
            const threadId = commentThreadAt(view.state, pos);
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

/** The thread a click at `pos` means: the narrowest visible span holding it, open threads before a resolved one. */
export function commentThreadAt(state: EditorState, pos: number): string | undefined {
  const anchoring = key.getState(state);
  if (anchoring === undefined) return undefined;
  const visible = [...anchoring.resolved.values()].filter(
    (span) =>
      span.from <= pos && pos <= span.to && (span.status === "open" || span.threadId === anchoring.activeThreadId),
  );
  const rank = (span: ResolvedSpan) => (span.status === "open" ? 0 : 1);
  return visible.toSorted((a, b) => rank(a) - rank(b) || a.to - a.from - (b.to - b.from))[0]?.threadId;
}

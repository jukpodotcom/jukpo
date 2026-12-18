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
    fromRel: positionAt(sync, from),
    toRel: positionAt(sync, to),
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

// A span holds the characters it was taken on and edits that change or replace them: both endpoints use Yjs `assoc = 0`
// so words typed before the span stay outside, while typing inside, fixing either end, or replacing the words stays
// linked, and erasing the span leaves both endpoints collapsed at the same spot.
function positionAt(sync: SyncState, pos: number): string {
  const before = absolutePositionToRelativePosition(pos, sync.type, sync.binding.mapping);
  const at = Y.createAbsolutePositionFromRelativePosition(before, sync.doc);
  const relative = at === null ? before : Y.createRelativePositionFromTypeIndex(at.type, at.index, 0);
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
  return holdsText(state.doc, { from, to }) ? { kind: "found", span: { from, to } } : { kind: "deleted" };
}

// A Yjs item deleted and garbage-collected on another Device still leaves its (client, clock) in the store's state
// vector, distinguishing an erased block in this Page from an anchor imported from another Yjs history.
function isKnownInDoc(doc: Y.Doc, relative: Y.RelativePosition): boolean {
  const id = relative.item ?? relative.type;
  if (id !== null) return id.clock < Y.getState(doc.store, id.client);
  return relative.tname !== null && doc.share.has(relative.tname);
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

// When a block's Yjs node was replaced (such as turning a paragraph into a heading) rather than erased, the surrounding
// characters on that block still match verbatim; an unrelated copy of the same words elsewhere does not.
function strictQuotedSpan(body: BodyText, { prefix, quote, suffix }: CommentAnchor): Span | undefined {
  if (quote.trim() === "") return undefined;
  const linePrefix = prefix.slice(prefix.lastIndexOf("\n") + 1);
  const suffixBreak = suffix.indexOf("\n");
  const lineSuffix = suffixBreak < 0 ? suffix : suffix.slice(0, suffixBreak);
  const sameBlock = linePrefix !== "" || lineSuffix !== "";
  const needBefore = (sameBlock ? linePrefix : prefix).slice(-strictContextLength);
  const needAfter = (sameBlock ? lineSuffix : suffix).slice(0, strictContextLength);
  let match: Span | undefined;
  for (let at = body.text.indexOf(quote); at >= 0; at = body.text.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    if (needBefore !== "" && body.text.slice(Math.max(0, at - needBefore.length), at) !== needBefore) continue;
    if (needAfter !== "" && body.text.slice(end, end + needAfter.length) !== needAfter) continue;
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
// afresh; an edit made here reaches Yjs just after this transaction, so ProseMirror's mapping holds the spans until
// the plugin view reconciles them against Yjs in the same frame.
function follow(transaction: Transaction, anchoring: Anchoring, state: EditorState): Anchoring {
  const draft = anchoring.draftRange;
  const shown = { ...anchoring, draftRange: draft && mapped(transaction, draft) };
  const sync: unknown = transaction.getMeta(ySyncPluginKey);
  if (typeof sync === "object" && sync !== null && Reflect.get(sync, "isChangeOrigin") === true) {
    return anchor(state, shown, (thread) => resolveCommentAnchor(state, thread.anchor));
  }
  return anchor(state, shown, (thread) => {
    const was = anchoring.resolved.get(thread.id);
    if (was === undefined) return null;
    const span = { ...mapped(transaction, was), via: was.via };
    return holdsText(state.doc, span) ? span : null;
  });
}

// Matches `positionAt`: words typed before `from` stay outside, while edits at or inside the span stay with it.
const mapped = (transaction: Transaction, { from, to }: Span): Span => ({
  from: transaction.mapping.map(from, 1),
  to: transaction.mapping.map(to, 1),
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
              return anchor(state, anchoring, (thread) => resolveCommentAnchor(state, thread.anchor));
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
              if (current === undefined || current.threads.length === 0 || scheduled) return;
              scheduled = true;
              queueMicrotask(() => {
                scheduled = false;
                if (view.isDestroyed) return;
                const latest = key.getState(view.state);
                if (latest === undefined || latest.threads.length === 0) return;
                const fresh = anchor(view.state, latest, (thread) => resolveCommentAnchor(view.state, thread.anchor));
                if (!sameResolved(latest.resolved, fresh.resolved)) {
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

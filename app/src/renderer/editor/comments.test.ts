// @vitest-environment jsdom
import { encodeBase64 } from "@jukpo/core";
import type { CommentAnchor, CommentStatus } from "@jukpo/core/comments";
import type { Editor, JSONContent } from "@tiptap/core";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { describe, expect, it, vi } from "vitest";
import {
  captureCommentAnchor,
  commentableSelection,
  commentDraftIn,
  commentThreadAt,
  resolveCommentAnchor,
  resolvedCommentsIn,
  showCommentAnchors,
  type AnchoredThread,
} from "./comments";
import { after, noteEditor, sharedNoteEditors } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

const line = (text: string): JSONContent => ({ type: "paragraph", content: [{ type: "text", text }] });
const code = (text: string): JSONContent => ({ type: "codeBlock", content: [{ type: "text", text }] });

/** An anchor on the first `words` in `editor`'s body. */
function anchorOn(editor: Editor, words: string): CommentAnchor {
  const to = after(editor, words);
  const anchor = captureCommentAnchor(editor.state, to - words.length, to);
  if (anchor === undefined) throw new Error(`No anchor on "${words}".`);
  return anchor;
}

/** The text of `anchor`'s span in `editor` now, or null once it is detached. */
function spanText(editor: Editor, anchor: CommentAnchor): string | null {
  const span = resolveCommentAnchor(editor.state, anchor);
  return span === null ? null : editor.state.doc.textBetween(span.from, span.to, "\n");
}

const thread = (id: string, anchor: CommentAnchor, status: CommentStatus = "open"): AnchoredThread => ({
  id,
  anchor,
  status,
});

function show(editor: Editor, threads: readonly AnchoredThread[], activeThreadId?: string): void {
  showCommentAnchors(editor.view, { threads, activeThreadId, draftRange: undefined });
}

const highlights = (editor: Editor) =>
  [...editor.view.dom.querySelectorAll<HTMLElement>("[data-comment-thread]")].map((element) => ({
    thread: element.dataset.commentThread,
    text: element.textContent,
    className: element.className,
  }));

function sharedDocOf(editor: Editor) {
  const doc = ySyncPluginKey.getState(editor.state)?.doc;
  if (doc === undefined) throw new Error("The editor shares no Yjs document.");
  return doc;
}

describe("commentableSelection", () => {
  it("offers any selected text, in code too, but not blank space", () => {
    const { editor } = noteEditor([line("plain words"), code("const x = 1;"), line("   ")]);
    editor.commands.setTextSelection({ from: after(editor, "const") - 5, to: after(editor, "const") });
    expect(commentableSelection(editor)).toEqual({ from: after(editor, "const") - 5, to: after(editor, "const") });

    const blank = after(editor, "const x = 1;") + 2;
    editor.commands.setTextSelection({ from: blank, to: blank + 3 });
    expect(commentableSelection(editor)).toBeUndefined();

    editor.commands.setTextSelection(after(editor, "plain"));
    expect(commentableSelection(editor)).toBeUndefined();
  });

  it("works while the Page is read-only", () => {
    const { editor } = noteEditor([line("read this")]);
    editor.setEditable(false);
    editor.commands.setTextSelection({ from: 1, to: after(editor, "read") });
    expect(commentableSelection(editor)).toEqual({ from: 1, to: after(editor, "read") });
  });
});

describe("a comment anchor", () => {
  it("keeps the quote and a little context either side, and finds its span on the other Device", () => {
    const { mine, theirs } = sharedNoteEditors([line("The quick brown fox"), line("jumps over the dog")]);
    const anchor = anchorOn(mine, "brown fox");
    expect(anchor).toMatchObject({ prefix: "The quick ", quote: "brown fox", suffix: "\njumps over the dog" });
    expect(resolveCommentAnchor(theirs.state, anchor)?.via).toBe("yjs");
    expect(spanText(theirs, anchor)).toBe("brown fox");
  });

  it("is not taken on an empty, unshared, or blank span", () => {
    const { mine } = sharedNoteEditors([line("words  here")]);
    const gap = after(mine, "words");
    expect(captureCommentAnchor(mine.state, gap, gap + 2)).toBeUndefined();
    expect(captureCommentAnchor(mine.state, gap, gap)).toBeUndefined();
    const { editor } = noteEditor([line("alone")]);
    expect(captureCommentAnchor(editor.state, 1, 4)).toBeUndefined();
  });

  it("clips a long quote and its context without splitting a character", () => {
    const long = `${"😀".repeat(1500)}`;
    const { mine } = sharedNoteEditors([line(`${"😀".repeat(50)}start ${long} end${"😀".repeat(50)}`)]);
    const anchor = anchorOn(mine, `start ${long} end`);
    expect(anchor.quote.length).toBeLessThanOrEqual(2000);
    expect(anchor.quote.startsWith("start ")).toBe(true);
    for (const text of [anchor.quote, anchor.prefix, anchor.suffix]) expect(text.isWellFormed()).toBe(true);
    expect(anchor.prefix.length).toBeLessThanOrEqual(80);
    expect(anchor.suffix.length).toBeLessThanOrEqual(80);
  });

  it("follows its text as the other Device writes before it, inside it, and after it", () => {
    const { mine, theirs } = sharedNoteEditors([line("one two three four")]);
    const anchor = anchorOn(mine, "two three");
    theirs.commands.insertContentAt(1, "zero ");
    theirs.commands.insertContentAt(after(theirs, "two"), " and a half");
    theirs.commands.insertContentAt(after(theirs, "four"), " five");
    expect(spanText(mine, anchor)).toBe("two and a half three");
    expect(spanText(theirs, anchor)).toBe("two and a half three");

    theirs.commands.insertContentAt(after(theirs, "half three"), "!");
    theirs.commands.insertContentAt(after(theirs, "zero one "), "~");
    expect(spanText(mine, anchor)).toBe("two and a half three");

    const start = after(theirs, "two and") - "two and".length;
    theirs.commands.deleteRange({ from: start, to: start + "two and ".length });
    expect(spanText(mine, anchor)).toBe("a half three");
  });

  it("is found by its words and their context once its Yjs positions point nowhere", () => {
    const { mine } = sharedNoteEditors([line("the cat sat. the cat ran. the cat sat.")]);
    // An anchor taken in another copy of the same words has Yjs positions this body never held.
    const elsewhere = sharedNoteEditors([line("the cat sat. the cat ran. the cat sat.")]).mine;
    const ranCat = { ...anchorOn(elsewhere, "the cat"), prefix: "sat. ", suffix: " ran." };
    const span = resolveCommentAnchor(mine.state, ranCat);
    expect(span?.via).toBe("quote");
    expect(span?.from).toBe(after(mine, "sat. the cat") - "the cat".length);
  });

  it("is found by its words once the other Device cuts them and pastes them elsewhere", () => {
    const { mine, theirs } = sharedNoteEditors([line("alpha"), line("moved words"), line("omega")]);
    const anchor = anchorOn(mine, "moved words");
    const start = after(theirs, "moved words") - "moved words".length - 1;
    theirs.commands.deleteRange({ from: start, to: start + "moved words".length + 2 });
    theirs.commands.insertContentAt(after(theirs, "omega") + 1, line("moved words"));
    expect(resolveCommentAnchor(mine.state, anchor)?.via).toBe("quote");
    expect(spanText(mine, anchor)).toBe("moved words");
  });

  it("is detached once its text is deleted, here or on the other Device", () => {
    const { mine, theirs } = sharedNoteEditors([line("keep this"), line("drop that"), line("and this")]);
    const anchor = anchorOn(mine, "drop that");
    const start = after(theirs, "drop that") - "drop that".length;
    theirs.commands.deleteRange({ from: start, to: start + "drop that".length });
    expect(spanText(mine, anchor)).toBeNull();
    expect(spanText(theirs, anchor)).toBeNull();
  });

  it("points nowhere, rather than throwing, when its positions are not Yjs positions", () => {
    const { mine } = sharedNoteEditors([line("solid text")]);
    const junk = encodeBase64(new Uint8Array([255, 255, 255, 255, 7]));
    const anchor = { ...anchorOn(mine, "solid"), fromRel: junk, toRel: junk, quote: "missing" };
    expect(resolveCommentAnchor(mine.state, anchor)).toBeNull();
  });
});

describe("drawn comment spans", () => {
  it("mark open threads, hide resolved ones unless active, and follow the body as it changes", () => {
    const { mine, theirs } = sharedNoteEditors([line("first words here"), line("second words there")]);
    const open = anchorOn(mine, "first words");
    const resolved = anchorOn(mine, "second words");
    show(mine, [thread("a", open), thread("b", resolved, "resolved")]);
    expect(highlights(mine)).toEqual([{ thread: "a", text: "first words", className: "comment-highlight" }]);

    show(mine, [thread("a", open), thread("b", resolved, "resolved")], "b");
    expect(highlights(mine)).toEqual([
      { thread: "a", text: "first words", className: "comment-highlight" },
      { thread: "b", text: "second words", className: "comment-highlight resolved active" },
    ]);

    theirs.commands.insertContentAt(1, "Our ");
    mine.commands.insertContentAt(after(mine, "first"), " few");
    mine.commands.insertContentAt(after(mine, "first few words"), "!");
    mine.commands.insertContentAt(after(mine, "Our "), "~");
    expect(highlights(mine)[0]?.text).toBe("first few words");
    expect(resolvedCommentsIn(mine.state).get("a")?.from).toBe(after(mine, "Our ~"));
  });

  it("drops a span once its text is deleted here, and finds it again when the words come back", () => {
    const { mine } = sharedNoteEditors([line("stay"), line("gone soon")]);
    show(mine, [thread("a", anchorOn(mine, "gone soon"))]);
    const start = after(mine, "gone soon") - "gone soon".length;
    mine.commands.deleteRange({ from: start, to: start + "gone soon".length });
    expect(resolvedCommentsIn(mine.state).has("a")).toBe(false);
    mine.commands.insertContentAt(start, "gone soon");
    expect(resolvedCommentsIn(mine.state).get("a")?.via).toBe("quote");
  });

  it("draws overlapping spans, and a click picks the narrowest open one", () => {
    const { mine } = sharedNoteEditors([line("a long sentence with a key phrase inside")]);
    const sentence = anchorOn(mine, "long sentence with a key phrase");
    const phrase = anchorOn(mine, "key phrase");
    show(mine, [thread("wide", sentence), thread("narrow", phrase), thread("done", phrase, "resolved")], "done");
    const inPhrase = after(mine, "key");
    expect(commentThreadAt(mine.state, inPhrase)).toBe("narrow");
    expect(commentThreadAt(mine.state, after(mine, "long"))).toBe("wide");
    expect(commentThreadAt(mine.state, after(mine, "inside"))).toBeUndefined();
    const marked = mine.view.dom.querySelectorAll("[data-comment-thread='narrow']");
    expect([...marked].map((element) => element.textContent).join("")).toBe("key phrase");
  });

  it("marks the span a new comment is being written on, following edits made meanwhile", () => {
    const { mine } = sharedNoteEditors([line("draft on this")]);
    const to = after(mine, "this");
    showCommentAnchors(mine.view, { threads: [], activeThreadId: undefined, draftRange: { from: to - 4, to } });
    mine.commands.insertContentAt(1, "A ");
    expect(commentDraftIn(mine.state)).toEqual({ from: to - 2, to: to + 2 });
    expect(mine.view.dom.querySelector(".comment-draft")?.textContent).toBe("this");
  });

  it("never changes the Page or its Yjs document", () => {
    const { mine, theirs } = sharedNoteEditors([line("untouched body text")]);
    const updates = vi.fn();
    const [myDoc, theirDoc] = [sharedDocOf(mine), sharedDocOf(theirs)];
    myDoc.on("update", updates);
    theirDoc.on("update", updates);
    const before = mine.getJSON();

    const anchor = anchorOn(mine, "body");
    show(mine, [thread("a", anchor)], "a");
    show(theirs, [thread("a", anchor, "resolved")], "a");
    showCommentAnchors(mine.view, { threads: [], activeThreadId: undefined, draftRange: { from: 1, to: 5 } });
    resolveCommentAnchor(theirs.state, anchor);
    commentThreadAt(mine.state, 3);

    expect(updates).not.toHaveBeenCalled();
    expect(mine.getJSON()).toEqual(before);
    expect(theirs.getJSON()).toEqual(before);
  });
});

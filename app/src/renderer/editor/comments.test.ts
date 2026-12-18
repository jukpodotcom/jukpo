// @vitest-environment jsdom
import { encodeBase64 } from "@jukpo/core";
import { maxAnchorQuoteLength, type CommentAnchor, type CommentStatus } from "@jukpo/core/comments";
import type { Editor, JSONContent } from "@tiptap/core";
import { ySyncPluginKey, yUndoPluginKey } from "@tiptap/y-tiptap";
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
  showCommentAnchors(editor.view, { threads, activeThreadId, draft: undefined });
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

  it("quotes a selection whole, refusing one longer than a quote holds, and clips context on a character", () => {
    const { mine } = sharedNoteEditors([line(`${"😀".repeat(50)}start mid end${"😀".repeat(50)}`)]);
    const anchor = anchorOn(mine, "start mid end");
    expect(anchor.quote).toBe("start mid end");
    for (const text of [anchor.prefix, anchor.suffix]) expect(text.isWellFormed()).toBe(true);
    expect(anchor.prefix.length).toBeLessThanOrEqual(80);
    expect(anchor.suffix.length).toBeLessThanOrEqual(80);

    const tooLong = sharedNoteEditors([line("x".repeat(maxAnchorQuoteLength + 1))]).mine;
    const end = tooLong.state.doc.content.size - 1;
    expect(captureCommentAnchor(tooLong.state, 1, end)).toBeUndefined();
    tooLong.commands.setTextSelection({ from: 1, to: end });
    expect(commentableSelection(tooLong)).toBeUndefined();
    tooLong.commands.setTextSelection({ from: 1, to: end - 1 });
    expect(commentableSelection(tooLong)).toEqual({ from: 1, to: end - 1 });
  });

  it("stays linked across edits inside, replacements, and first/last character fixes", async () => {
    const { mine, theirs } = sharedNoteEditors([line("one two three four")]);
    const anchor = anchorOn(mine, "two three");
    show(mine, [thread("a", anchor)]);

    theirs.commands.insertContentAt(1, "zero ");
    theirs.commands.insertContentAt(after(theirs, "two"), " and a half");
    theirs.commands.insertContentAt(after(theirs, "four"), " five");
    expect(spanText(mine, anchor)).toBe("two and a half three");
    expect(spanText(theirs, anchor)).toBe("two and a half three");

    // Words written before the span stay outside it.
    theirs.commands.insertContentAt(after(theirs, "zero one "), "~");
    expect(spanText(mine, anchor)).toBe("two and a half three");

    // Fixing either the first or last letter keeps the edited character inside the highlight.
    const edgeTo = after(mine, "two and a half three");
    const edgeFrom = edgeTo - "two and a half three".length;
    mine.view.dispatch(mine.state.tr.delete(edgeTo - 1, edgeTo));
    mine.view.dispatch(mine.state.tr.insertText("y", edgeTo - 1));
    mine.view.dispatch(mine.state.tr.delete(edgeFrom, edgeFrom + 1));
    mine.view.dispatch(mine.state.tr.insertText("T", edgeFrom));
    await Promise.resolve();
    expect(spanText(mine, anchor)).toBe("Two and a half threy");
    expect(spanText(theirs, anchor)).toBe("Two and a half threy");
    expect(highlights(mine)[0]?.text).toBe("Two and a half threy");

    // Replacing every word of the span detaches it on both Devices: Yjs cannot tell that from new words typed later.
    const replaceTo = after(mine, "Two and a half threy");
    const replaceFrom = replaceTo - "Two and a half threy".length;
    mine.view.dispatch(mine.state.tr.insertText("updated span", replaceFrom, replaceTo));
    await Promise.resolve();
    expect(spanText(mine, anchor)).toBeNull();
    expect(spanText(theirs, anchor)).toBeNull();
    expect(highlights(mine)).toEqual([]);

    // Its original words coming back to that spot, as an Undo does, re-link it live.
    mine.view.dispatch(mine.state.tr.insertText("two three", replaceFrom, after(mine, "updated span")));
    await Promise.resolve();
    expect(spanText(mine, anchor)).toBe("two three");
    expect(spanText(theirs, anchor)).toBe("two three");
    expect(highlights(mine)[0]?.text).toBe("two three");
  });

  it("is found by its words and their context once its Yjs positions belong to another history", () => {
    const { mine } = sharedNoteEditors([line("the cat sat. the cat ran. the cat sat.")]);
    // An anchor taken in another copy of the same words has Yjs positions this body never held.
    const elsewhere = sharedNoteEditors([line("the cat sat. the cat ran. the cat sat.")]).mine;
    const ranCat = { ...anchorOn(elsewhere, "the cat"), prefix: "sat. ", suffix: " ran." };
    const span = resolveCommentAnchor(mine.state, ranCat);
    expect(span?.via).toBe("quote");
    expect(span?.from).toBe(after(mine, "sat. the cat") - "the cat".length);
  });

  it("stays anchored across heading conversion only while the context on both sides is unchanged", async () => {
    // Only paragraph (where LastLine appends a trailing empty paragraph that Yjs reuses).
    const only = sharedNoteEditors([line("say hello now")]);
    const onlyAnchor = anchorOn(only.mine, "hello");
    show(only.mine, [thread("only", onlyAnchor)]);
    only.mine.chain().setTextSelection(after(only.mine, "hello")).setHeading({ level: 2 }).run();
    await Promise.resolve();
    expect(spanText(only.mine, onlyAnchor)).toBe("hello");
    expect(spanText(only.theirs, onlyAnchor)).toBe("hello");

    // Multi-paragraph: the converted heading is found again by its words and unchanged context.
    const { mine, theirs } = sharedNoteEditors([line("say hello now"), line("keep this paragraph")]);
    const anchor = anchorOn(mine, "hello");
    show(mine, [thread("a", anchor)]);
    const to = after(mine, "hello");
    mine.chain().setTextSelection(to).setHeading({ level: 2 }).run();
    await Promise.resolve();
    expect(resolveCommentAnchor(mine.state, anchor)?.via).toBe("quote");
    expect(spanText(mine, anchor)).toBe("hello");
    expect(spanText(theirs, anchor)).toBe("hello");
    expect(highlights(mine)[0]?.text).toBe("hello");

    // Once its Yjs node is replaced, the heading holds the thread only while the context on both sides is unchanged:
    // a converted heading and a surviving duplicate look alike otherwise, so any nearby edit detaches it until undone.
    const secondTo = after(theirs, "keep this paragraph");
    const secondFrom = secondTo - "keep this paragraph".length;
    theirs.view.dispatch(theirs.state.tr.insertText("say hello now", secondFrom, secondTo));
    await Promise.resolve();
    expect(spanText(mine, anchor)).toBeNull();
    expect(spanText(theirs, anchor)).toBeNull();

    theirs.view.dispatch(
      theirs.state.tr.insertText(
        "keep this paragraph",
        secondFrom,
        after(theirs, "say hello now") + 2 + "say hello now".length,
      ),
    );
    await Promise.resolve();
    expect(spanText(mine, anchor)).toBe("hello");
    expect(spanText(theirs, anchor)).toBe("hello");

    theirs.view.dispatch(theirs.state.tr.insertText("goodbye", to - 5, to));
    await Promise.resolve();
    expect(spanText(mine, anchor)).toBeNull();
    expect(spanText(theirs, anchor)).toBeNull();
  });

  it("stays linked across Enter before or inside the highlight, and never swallows text typed after it", async () => {
    // Enter before commented words keeps the thread on the moved words.
    const beforeSplit = sharedNoteEditors([line("one two three four")]);
    const beforeAnchor = anchorOn(beforeSplit.mine, "three");
    beforeSplit.mine.chain().setTextSelection(after(beforeSplit.mine, "one")).splitBlock().run();
    expect(spanText(beforeSplit.mine, beforeAnchor)).toBe("three");
    expect(spanText(beforeSplit.theirs, beforeAnchor)).toBe("three");

    // Enter inside commented words keeps both halves linked across the split.
    const insideSplit = sharedNoteEditors([line("say hello world now")]);
    const insideAnchor = anchorOn(insideSplit.mine, "hello world");
    insideSplit.mine.chain().setTextSelection(after(insideSplit.mine, "hello ")).splitBlock().run();
    expect(spanText(insideSplit.mine, insideAnchor)).toBe("hello \nworld");
    expect(spanText(insideSplit.theirs, insideAnchor)).toBe("hello \nworld");

    // The same split holds with a paragraph below, while deleting the quote's tail never borrows a paragraph that
    // merely starts with the deleted words.
    const splitAbove = sharedNoteEditors([line("say hello world now"), line("next")]);
    const splitAnchor = anchorOn(splitAbove.mine, "hello world");
    splitAbove.mine.chain().setTextSelection(after(splitAbove.mine, "hello ")).splitBlock().run();
    expect(spanText(splitAbove.theirs, splitAnchor)).toBe("hello \nworld");
    const tailGone = sharedNoteEditors([line("say hello world"), line("world")]);
    const tailAnchor = anchorOn(tailGone.mine, "hello world");
    const tailEnd = after(tailGone.mine, "hello world");
    tailGone.mine.view.dispatch(tailGone.mine.state.tr.delete(tailEnd - "world".length, tailEnd));
    expect(spanText(tailGone.mine, tailAnchor)).toBe("hello ");
    expect(spanText(tailGone.theirs, tailAnchor)).toBe("hello ");

    // Typing after a commented span at end-of-paragraph or punctuation mid-paragraph stays outside the span.
    const endOfLine = sharedNoteEditors([line("hello world")]);
    const endAnchor = anchorOn(endOfLine.mine, "world");
    endOfLine.mine.commands.insertContentAt(after(endOfLine.mine, "world"), " and more sentences.");
    expect(spanText(endOfLine.mine, endAnchor)).toBe("world");
    expect(spanText(endOfLine.theirs, endAnchor)).toBe("world");

    const midLine = sharedNoteEditors([line("hello world here")]);
    const midAnchor = anchorOn(midLine.mine, "world");
    midLine.mine.commands.insertContentAt(after(midLine.mine, "world"), ", everyone");
    expect(spanText(midLine.mine, midAnchor)).toBe("world");
    expect(spanText(midLine.theirs, midAnchor)).toBe("world");
  });

  it("re-links consistently across Devices after undoing a deletion", () => {
    const { mine, theirs } = sharedNoteEditors([line("keep these words hereafter")]);
    const anchor = anchorOn(mine, "these words");
    const to = after(mine, "these words");
    // Keep the Page's setup out of the step that Undo takes back.
    yUndoPluginKey.getState(mine.state)?.undoManager.stopCapturing();
    mine.view.dispatch(mine.state.tr.delete(to - "these words".length, to));
    expect(spanText(mine, anchor)).toBeNull();
    expect(spanText(theirs, anchor)).toBeNull();
    mine.commands.undo();
    expect(theirs.getText()).toBe("keep these words hereafter");
    expect(spanText(mine, anchor)).toBe("these words");
    expect(spanText(theirs, anchor)).toBe("these words");
  });

  it("never lets a span absorb words added after it when its last letter is deleted", () => {
    const { mine, theirs } = sharedNoteEditors([line("hello world")]);
    const anchor = anchorOn(mine, "world");
    const to = after(mine, "world");
    mine.commands.insertContentAt(to, " and more");
    mine.view.dispatch(mine.state.tr.delete(to - 1, to));
    expect(spanText(mine, anchor)).toBe("worl");
    expect(spanText(theirs, anchor)).toBe("worl");

    // The same holds mid-paragraph, where the span's old suffix still follows the added words.
    const mid = sharedNoteEditors([line("hello world here")]);
    const midAnchor = anchorOn(mid.mine, "world");
    const midTo = after(mid.mine, "world");
    mid.mine.commands.insertContentAt(midTo, " and more");
    mid.mine.view.dispatch(mid.mine.state.tr.delete(midTo - 1, midTo));
    expect(spanText(mid.mine, midAnchor)).toBe("worl");
    expect(spanText(mid.theirs, midAnchor)).toBe("worl");
  });

  it("stays detached when erased, even if identical or shared-context blocks exist elsewhere", async () => {
    const { mine, theirs } = sharedNoteEditors([line("first plan here"), line("second plan there")]);
    const to = after(mine, "second plan");
    const from = to - "plan".length;
    const anchor = captureCommentAnchor(mine.state, from, to);
    if (anchor === undefined) throw new Error("No anchor on second plan.");
    show(mine, [thread("a", anchor)]);

    // Erasing just the highlighted word never jumps to "plan" in the first paragraph.
    mine.view.dispatch(mine.state.tr.delete(from, to));
    await Promise.resolve();
    expect(spanText(mine, anchor)).toBeNull();
    expect(spanText(theirs, anchor)).toBeNull();
    expect(highlights(mine)).toEqual([]);
    expect(resolvedCommentsIn(mine.state).has("a")).toBe(false);

    // Deleting a block with an identical copy elsewhere stays detached.
    const identical = sharedNoteEditors([
      line("say hello now"),
      line("Unrelated intervening text"),
      line("say hello now"),
    ]);
    const identicalAnchor = anchorOn(identical.mine, "hello");
    identical.mine.view.dispatch(identical.mine.state.tr.delete(0, identical.mine.state.doc.child(0).nodeSize));
    expect(spanText(identical.mine, identicalAnchor)).toBeNull();
    expect(spanText(identical.theirs, identicalAnchor)).toBeNull();

    // Deleting a block sharing only a line prefix or suffix with another block stays detached.
    const sharedPrefix = sharedNoteEditors([line("foo bar"), line("foo bar baz")]);
    const prefixAnchor = anchorOn(sharedPrefix.mine, "bar");
    sharedPrefix.mine.view.dispatch(
      sharedPrefix.mine.state.tr.delete(0, sharedPrefix.mine.state.doc.child(0).nodeSize),
    );
    expect(spanText(sharedPrefix.mine, prefixAnchor)).toBeNull();

    const sharedSuffix = sharedNoteEditors([line("bar baz"), line("foo bar baz")]);
    const suffixAnchor = anchorOn(sharedSuffix.mine, "bar");
    sharedSuffix.mine.view.dispatch(
      sharedSuffix.mine.state.tr.delete(0, sharedSuffix.mine.state.doc.child(0).nodeSize),
    );
    expect(spanText(sharedSuffix.mine, suffixAnchor)).toBeNull();

    // Deleting a block whose 80-char context windows fit wholly inside an identical surviving block stays detached.
    const pad = "word ".repeat(20);
    const longLine = `${pad}target${pad}`;
    const longDup = sharedNoteEditors([line(longLine), line("Unrelated intervening text"), line(longLine)]);
    const longAnchor = anchorOn(longDup.mine, "target");
    longDup.mine.view.dispatch(longDup.mine.state.tr.delete(0, longDup.mine.state.doc.child(0).nodeSize));
    expect(spanText(longDup.mine, longAnchor)).toBeNull();
    expect(spanText(longDup.theirs, longAnchor)).toBeNull();

    // Deleting a block together with its neighbor never moves the thread to an identical block further on.
    const pair = sharedNoteEditors([line("say hello now"), line("spacer"), line("say hello now"), line("tail")]);
    const pairAnchor = anchorOn(pair.mine, "hello");
    const pairEnd = pair.mine.state.doc.child(0).nodeSize + pair.mine.state.doc.child(1).nodeSize;
    pair.mine.view.dispatch(pair.mine.state.tr.delete(0, pairEnd));
    await Promise.resolve();
    expect(spanText(pair.mine, pairAnchor)).toBeNull();
    expect(spanText(pair.theirs, pairAnchor)).toBeNull();

    // Deleting the first or last of two adjacent identical blocks never moves the thread to the one left behind.
    const firstTwin = sharedNoteEditors([line("target"), line("target"), line("other")]);
    const firstAnchor = anchorOn(firstTwin.mine, "target");
    firstTwin.mine.view.dispatch(firstTwin.mine.state.tr.delete(0, firstTwin.mine.state.doc.child(0).nodeSize));
    await Promise.resolve();
    expect(spanText(firstTwin.mine, firstAnchor)).toBeNull();
    expect(spanText(firstTwin.theirs, firstAnchor)).toBeNull();

    const lastTwin = sharedNoteEditors([line("other"), line("target"), line("target")]);
    const lastEnd = lastTwin.mine.state.doc.content.size - 1;
    const lastAnchor = captureCommentAnchor(lastTwin.mine.state, lastEnd - "target".length, lastEnd);
    if (lastAnchor === undefined) throw new Error("No anchor on the last block.");
    const lastStart = lastTwin.mine.state.doc.content.size - lastTwin.mine.state.doc.child(2).nodeSize;
    lastTwin.mine.view.dispatch(lastTwin.mine.state.tr.delete(lastStart, lastTwin.mine.state.doc.content.size));
    await Promise.resolve();
    expect(spanText(lastTwin.mine, lastAnchor)).toBeNull();
    expect(spanText(lastTwin.theirs, lastAnchor)).toBeNull();
  });

  it("keeps the surviving part of a span across blocks when the block holding one end is deleted", async () => {
    // The middle block is code holding a line break of its own.
    for (const [deleted, kept] of [
      [2, "beta\none\ntwo"],
      [0, "one\ntwo\ngamma"],
    ] as const) {
      const { mine, theirs } = sharedNoteEditors([
        line("alpha beta"),
        code("one\ntwo"),
        line("gamma delta"),
        line("end"),
      ]);
      const across = captureCommentAnchor(mine.state, after(mine, "alpha "), after(mine, "gamma"));
      if (across === undefined) throw new Error("No anchor across blocks.");
      let start = 0;
      for (let index = 0; index < deleted; index++) start += mine.state.doc.child(index).nodeSize;
      mine.view.dispatch(mine.state.tr.delete(start, start + mine.state.doc.child(deleted).nodeSize));
      await Promise.resolve();
      expect(spanText(mine, across)).toBe(kept);
      expect(spanText(theirs, across)).toBe(kept);
    }
  });

  it("resolves an erased block's anchor against a long line of repeated context without stalling", async () => {
    const { mine } = sharedNoteEditors([line("gone words"), line("ab".repeat(20_000))]);
    const erased = { ...anchorOn(mine, "gone"), prefix: "ab".repeat(40), suffix: "zz", quote: "missing" };
    mine.view.dispatch(mine.state.tr.delete(0, mine.state.doc.child(0).nodeSize));
    await Promise.resolve();
    const started = performance.now();
    expect(resolveCommentAnchor(mine.state, erased)).toBeNull();
    expect(performance.now() - started).toBeLessThan(250);
  });

  it("preserves cross-paragraph spans and partial-word boundaries when deleting the first character", async () => {
    const cross = sharedNoteEditors([line("alpha beta"), line("gamma delta")]);
    const crossFrom = after(cross.mine, "alpha") - "alpha".length;
    const crossTo = after(cross.mine, "gamma");
    const crossAnchor = captureCommentAnchor(cross.mine.state, crossFrom, crossTo);
    if (crossAnchor === undefined) throw new Error("Missing cross-paragraph anchor.");
    cross.mine.view.dispatch(cross.mine.state.tr.delete(crossFrom, crossFrom + 1));
    await Promise.resolve();
    expect(spanText(cross.mine, crossAnchor)).toBe("lpha beta\ngamma");
    expect(spanText(cross.theirs, crossAnchor)).toBe("lpha beta\ngamma");

    const partial = sharedNoteEditors([line("say hello now")]);
    const partAnchor = anchorOn(partial.mine, "hel");
    const partFrom = after(partial.mine, "hel") - 3;
    partial.mine.view.dispatch(partial.mine.state.tr.delete(partFrom, partFrom + 1));
    await Promise.resolve();
    expect(spanText(partial.mine, partAnchor)).toBe("el");
    expect(spanText(partial.theirs, partAnchor)).toBe("el");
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
    mine.commands.insertContentAt(after(mine, "Our "), "~");
    expect(highlights(mine)[0]?.text).toBe("first few words");
    expect(resolvedCommentsIn(mine.state).get("a")?.from).toBe(after(mine, "Our ~"));
  });

  it("drops a span once its text is deleted here, and re-links only when its own words come back", async () => {
    const { mine } = sharedNoteEditors([line("stay"), line("gone soon")]);
    show(mine, [thread("a", anchorOn(mine, "gone soon"))]);
    const start = after(mine, "gone soon") - "gone soon".length;
    mine.commands.deleteRange({ from: start, to: start + "gone soon".length });
    await Promise.resolve();
    expect(resolvedCommentsIn(mine.state).has("a")).toBe(false);

    // Other words typed where the span was, in a later step, are not the commented words.
    mine.commands.insertContentAt(start, "unrelated");
    await Promise.resolve();
    expect(resolvedCommentsIn(mine.state).has("a")).toBe(false);
    expect(highlights(mine)).toEqual([]);

    mine.commands.deleteRange({ from: start, to: start + "unrelated".length });
    mine.commands.insertContentAt(start, "gone soon");
    await Promise.resolve();
    expect(resolvedCommentsIn(mine.state).get("a")?.via).toBe("yjs");
    expect(highlights(mine)[0]?.text).toBe("gone soon");
  });

  it("draws overlapping spans, prefers the span starting at an adjacent boundary, and picks narrowest open", () => {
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

    // Adjacent spans sharing a boundary position pick the span starting at that position (or the clicked DOM hit).
    const adjacent = sharedNoteEditors([line("abcdeFGHIJ")]).mine;
    show(adjacent, [thread("left", anchorOn(adjacent, "e")), thread("right", anchorOn(adjacent, "FGHIJ"))]);
    const boundary = after(adjacent, "abcde");
    expect(commentThreadAt(adjacent.state, boundary)).toBe("right");
    expect(commentThreadAt(adjacent.state, boundary, new Set(["left"]))).toBe("left");
    expect(commentThreadAt(adjacent.state, boundary, new Set(["right"]))).toBe("right");
  });

  it("marks a new comment draft, follows remote block changes via its anchor, and clears if erased", () => {
    // Leading words beyond the 80 characters of context, so editing them leaves the anchor's context intact.
    const { mine, theirs } = sharedNoteEditors([line(`${"lead ".repeat(20)}draft on this`), line("second line")]);
    const to = after(mine, "this");
    const draftAnchor = anchorOn(mine, "this");
    showCommentAnchors(mine.view, { threads: [], activeThreadId: undefined, draft: draftAnchor });
    expect(commentDraftIn(mine.state)).toEqual({ from: to - 4, to });
    mine.commands.insertContentAt(1, "A ");
    expect(commentDraftIn(mine.state)).toEqual({ from: to - 2, to: to + 2 });
    expect(mine.view.dom.querySelector(".comment-draft")?.textContent).toBe("this");
    // Showing the same draft again, as a reload of the threads does, keeps the span it has followed.
    showCommentAnchors(mine.view, { threads: [], activeThreadId: undefined, draft: draftAnchor });
    expect(commentDraftIn(mine.state)).toEqual({ from: to - 2, to: to + 2 });

    // Remote block replacement (paragraph -> heading) keeps the draft span anchored instead of inverting it.
    theirs.chain().setTextSelection(after(theirs, "this")).setHeading({ level: 2 }).run();
    const afterHeading = commentDraftIn(mine.state);
    expect(afterHeading).toBeDefined();
    if (afterHeading !== undefined) {
      expect(mine.state.doc.textBetween(afterHeading.from, afterHeading.to, "\n")).toBe("this");
    }

    // A remote edit to its context after that replacement detaches the draft, as it would a thread.
    const secondTo = after(theirs, "second line");
    theirs.view.dispatch(theirs.state.tr.insertText("other", secondTo - "line".length, secondTo));
    expect(commentDraftIn(mine.state)).toBeUndefined();
    theirs.view.dispatch(theirs.state.tr.insertText("line", secondTo - "line".length, after(theirs, "second other")));
    expect(commentDraftIn(mine.state)).toBeDefined();

    // Remote deletion of the drafted text detaches the draft span cleanly.
    const delTo = after(theirs, "this");
    theirs.view.dispatch(theirs.state.tr.delete(delTo - 4, delTo));
    expect(commentDraftIn(mine.state)).toBeUndefined();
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
    showCommentAnchors(mine.view, { threads: [], activeThreadId: undefined, draft: anchor });
    resolveCommentAnchor(theirs.state, anchor);
    commentThreadAt(mine.state, 3);

    expect(updates).not.toHaveBeenCalled();
    expect(mine.getJSON()).toEqual(before);
    expect(theirs.getJSON()).toEqual(before);
  });
});

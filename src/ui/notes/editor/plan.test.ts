import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { plan, type Piece } from "./plan";
import { markdownSupport } from "./syntax";

/**
 * The pieces for `doc` with the cursor at `at` ("|" in the text marks it); no cursor if there is none, and then the
 * editor has no focus.
 */
function pieces(source: string, focused = true): { doc: string; out: Piece[] } {
  const at = source.indexOf("|");
  const doc = source.replace("|", "");
  const state = EditorState.create({ doc, extensions: [markdownSupport()], selection: { anchor: at === -1 ? 0 : at } });
  ensureSyntaxTree(state, doc.length, 5000);
  return { doc, out: plan(state, { ranges: state.selection.ranges, focused: focused && at !== -1 }) };
}
const text = (doc: string, p: { from: number; to: number }) => doc.slice(p.from, p.to);
const hidden = (source: string) => {
  const { doc, out } = pieces(source);
  return out.filter((p): p is Extract<Piece, { kind: "hide" }> => p.kind === "hide").map((p) => text(doc, p));
};
const marks = (source: string, cls: string) => {
  const { doc, out } = pieces(source);
  return out
    .filter((p): p is Extract<Piece, { kind: "mark" }> => p.kind === "mark" && p.cls === cls)
    .map((p) => text(doc, p));
};
const lines = (source: string) =>
  pieces(source)
    .out.filter((p) => p.kind === "line")
    .map((p) => (p as { cls: string }).cls);

describe("headings", () => {
  it("get a class by level, and lose their hashes except on the active line", () => {
    expect(lines("# One\n|text")).toEqual(["cm-lp-h1"]);
    expect(hidden("# One\n|text")).toEqual(["# "]);
    expect(hidden("|# One\ntext")).toEqual([]);
    expect(lines("###### Six\n|x")).toEqual(["cm-lp-h6"]);
  });
  it("a `#` with no space is not a heading", () => {
    expect(lines("#tag\n|x")).toEqual([]);
  });
});

describe("emphasis, strikethrough and code", () => {
  it("are styled and lose their marks, except on the active line", () => {
    expect(marks("**bold** and *it* and ~~gone~~ and `code`\n|x", "cm-lp-strong")).toEqual(["**bold**"]);
    expect(marks("**bold** and *it* and ~~gone~~ and `code`\n|x", "cm-lp-em")).toEqual(["*it*"]);
    expect(marks("**bold** and *it* and ~~gone~~ and `code`\n|x", "cm-lp-strike")).toEqual(["~~gone~~"]);
    expect(marks("**bold** and *it* and ~~gone~~ and `code`\n|x", "cm-lp-code")).toEqual(["`code`"]);
    expect(hidden("**bold** and *it* and ~~gone~~ and `code`\n|x")).toEqual([
      "**",
      "**",
      "*",
      "*",
      "~~",
      "~~",
      "`",
      "`",
    ]);
    expect(hidden("**bold** and *it*|\nx")).toEqual([]);
  });
  it("nest: bold inside italic is both", () => {
    expect(marks("*a **b** c*\n|x", "cm-lp-strong")).toEqual(["**b**"]);
    expect(marks("*a **b** c*\n|x", "cm-lp-em")).toEqual(["*a **b** c*"]);
  });
  it("a selection across lines shows the source on each line it covers", () => {
    const doc = "**a**\n**b**\n**c**";
    const state = EditorState.create({ doc, extensions: [markdownSupport()], selection: { anchor: 0, head: 8 } });
    ensureSyntaxTree(state, doc.length, 5000);
    const out = plan(state, { ranges: state.selection.ranges, focused: true });
    expect(
      out
        .filter((p) => p.kind === "hide")
        .map((p) => doc.slice((p as { from: number }).from, (p as { to: number }).to)),
    ).toEqual(["**", "**"]);
  });
  it("an editor without the focus shows no source at all", () => {
    expect(pieces("**a**\n|x", false).out.filter((p) => p.kind === "hide")).toHaveLength(2);
    const unfocused = pieces("|**a**", false);
    expect(unfocused.out.filter((p) => p.kind === "hide")).toHaveLength(2);
  });
});

describe("links", () => {
  it("show their text as a link and hide the brackets and the address, except on the active line", () => {
    expect(marks("see [the docs](https://example.com/a) now\n|x", "cm-lp-link")).toEqual(["the docs"]);
    expect(hidden("see [the docs](https://example.com/a) now\n|x")).toEqual(["[", "](https://example.com/a)"]);
    expect(hidden("see [the docs](https://example.com/a)| now")).toEqual([]);
    expect(marks("see [the docs](https://example.com/a)| now", "cm-lp-link")).toEqual(["the docs"]);
  });
  it("a bare address is styled as a link and kept", () => {
    expect(marks("go to https://example.com now\n|x", "cm-lp-link")).toEqual(["https://example.com"]);
    expect(hidden("go to https://example.com now\n|x")).toEqual([]);
  });
  it("a reference or shortcut link is left as written", () => {
    expect(hidden("[a][b]\n\n[b]: https://x.y\n|z")).toEqual([]);
  });
});

describe("lists and tasks", () => {
  it("a bullet is drawn as a dot, a number kept, except on the active line", () => {
    const b = pieces("- one\n- two\n|x");
    expect(b.out.filter((p) => p.kind === "bullet").map((p) => text(b.doc, p as never))).toEqual(["-", "-"]);
    expect(b.out.filter((p) => p.kind === "line").map((p) => (p as { cls: string }).cls)).toEqual([
      "cm-lp-li",
      "cm-lp-li",
    ]);
    expect(pieces("- one\n- tw|o").out.filter((p) => p.kind === "bullet")).toHaveLength(1);
    expect(marks("1. a\n2. b\n|x", "cm-lp-number")).toEqual(["1.", "2."]);
  });
  it(
    "a task is a checkbox that says whether it is done, with its list mark hidden; its source shows on the " +
      "active line",
    () => {
      const t = pieces("- [ ] buy milk\n- [x] call\n|x");
      expect(
        t.out
          .filter((p) => p.kind === "checkbox")
          .map((p) => [text(t.doc, p as never), (p as { checked: boolean }).checked]),
      ).toEqual([
        ["[ ]", false],
        ["[x]", true],
      ]);
      expect(t.out.filter((p) => p.kind === "hide").map((p) => text(t.doc, p as never))).toEqual(["- ", "- "]);
      expect(t.out.filter((p) => p.kind === "line" && (p as { cls: string }).cls === "cm-lp-done")).toHaveLength(1);
      expect(pieces("- [ ] buy| milk").out.filter((p) => p.kind === "checkbox")).toEqual([]);
    },
  );
});

describe("blockquotes and rules", () => {
  it("a quote has a class and loses its mark, except on the active line", () => {
    expect(lines("> said\n> more\n|x")).toEqual(["cm-lp-quote", "cm-lp-quote"]);
    expect(hidden("> said\n> more\n|x")).toEqual(["> ", "> "]);
    expect(hidden("> sa|id\n> more")).toEqual(["> "]);
  });
  it("a rule is drawn as a line and its dashes hidden, except on the active line", () => {
    expect(lines("a\n\n---\n\n|b")).toContain("cm-lp-hr");
    expect(hidden("a\n\n---\n\n|b")).toEqual(["---"]);
    expect(hidden("a\n\n--|-\n\nb")).toEqual([]);
  });
});

describe("fenced code", () => {
  const code = "```ts\nconst a = 1;\n```\n";
  it(
    "every line is a fence line, the first and last marked; the fences and info go unless the cursor " + "is inside",
    () => {
      expect(lines(`${code}|x`)).toEqual([
        "cm-lp-fence cm-lp-fence-first",
        "cm-lp-fence",
        "cm-lp-fence cm-lp-fence-last",
      ]);
      expect(hidden(`${code}|x`)).toEqual(["```", "```"]);
      expect(marks(`${code}|x`, "cm-lp-lang")).toEqual(["ts"]);
      expect(hidden("```ts\nconst| a = 1;\n```\n")).toEqual([]);
      expect(hidden("```ts\nconst a = 1;\n```|\n")).toEqual([]);
    },
  );
  it("nothing inside it is formatted: emphasis and maths in code stay text", () => {
    const { out } = pieces("```\n**not bold** $x$\n```\n|z");
    expect(out.some((p) => p.kind === "mark" && (p as { cls: string }).cls === "cm-lp-strong")).toBe(false);
    expect(out.some((p) => p.kind === "math")).toBe(false);
  });
});

describe("maths", () => {
  it("inline `$…$` is drawn as maths except on the active line, where its source is shown", () => {
    const m = pieces("the area is $\\pi r^2$ here\n|x");
    expect(m.out.filter((p) => p.kind === "math")).toEqual([
      expect.objectContaining({ tex: "\\pi r^2", display: false, block: false }),
    ]);
    const on = pieces("the area is $\\pi r^2$| here");
    expect(on.out.filter((p) => p.kind === "math")).toEqual([]);
    expect(on.out.filter((p) => p.kind === "mark").map((p) => (p as { cls: string }).cls)).toContain("cm-lp-math-src");
  });
  it(
    "`$$…$$` is display maths, inline or as a block of lines; the block shows its source while the cursor is in " +
      "it",
    () => {
      expect(pieces("so $$a+b$$ ok\n|x").out.filter((p) => p.kind === "math")).toEqual([
        expect.objectContaining({ tex: "a+b", display: true, block: false }),
      ]);
      const b = pieces("$$\n\\int_0^1 x\\,dx\n$$\n\n|x");
      expect(b.out.filter((p) => p.kind === "math")).toEqual([
        expect.objectContaining({ tex: "\\int_0^1 x\\,dx", display: true, block: true, from: 0, to: 20 }),
      ]);
      const inside = pieces("$$\n\\int_0^1| x\\,dx\n$$\n\nx");
      expect(inside.out.filter((p) => p.kind === "math")).toEqual([]);
      expect(inside.out.filter((p) => p.kind === "line").map((p) => (p as { cls: string }).cls)).toEqual([
        "cm-lp-math-src",
        "cm-lp-math-src",
        "cm-lp-math-src",
      ]);
    },
  );
  it("one-line `$$ x $$` is a block", () => {
    expect(pieces("$$ x^2 $$\n\n|y").out.filter((p) => p.kind === "math")).toEqual([
      expect.objectContaining({ tex: "x^2", block: true }),
    ]);
  });
  it("prices, escapes and an unclosed block are not maths", () => {
    expect(pieces("it costs $5 and $6 today\n|x").out.filter((p) => p.kind === "math")).toEqual([]);
    expect(pieces("a \\$x\\$ b\n|x").out.filter((p) => p.kind === "math")).toEqual([]);
    expect(pieces("$$\nnever closed\n\n|after").out.filter((p) => p.kind === "math")).toEqual([]);
    expect(pieces("a $ x$ b\n|x").out.filter((p) => p.kind === "math")).toEqual([]);
  });
});

describe("scope: a long note costs what is on screen", () => {
  const lines = Array.from({ length: 3000 }, (_, n) => `line ${n} with **bold** and [a link](https://x.y/${n})`);
  const long = `${lines.join("\n")}\n\n$$\nx^2\n$$\n\nend`;
  const state = () => {
    const s = EditorState.create({ doc: long, extensions: [markdownSupport()], selection: { anchor: long.length } });
    ensureSyntaxTree(s, long.length, 20_000);
    return s;
  };
  it("only the range asked for is worked out", () => {
    const s = state();
    const from = s.doc.line(100).from;
    const to = s.doc.line(110).to;
    const out = plan(s, { ranges: s.selection.ranges, focused: true }, { from, to, blocks: "skip" });
    expect(out.length).toBeGreaterThan(0);
    for (const p of out) {
      const at = p.kind === "line" ? p.at : p.from;
      expect(at).toBeGreaterThanOrEqual(from);
      expect(at).toBeLessThanOrEqual(to);
    }
    // 11 lines, each with bold (2 hidden marks) and a link (2 hidden parts): bounded by the range, not by the note.
    expect(out.length).toBeLessThan(150);
  });
  it("blocks of maths are the state field's alone, and the rest never contains them", () => {
    const doc = `${Array.from({ length: 40 }, (_, n) => `line ${n} with **bold**`).join("\n")}\n\n$$\nx^2\n$$\n\nend`;
    const s = EditorState.create({ doc, extensions: [markdownSupport()] });
    ensureSyntaxTree(s, doc.length, 5000);
    const where = { ranges: [{ from: 0, to: 0 }], focused: true };
    expect(plan(s, where, { blocks: "only" }).map((p) => p.kind)).toEqual(["math"]);
    expect(plan(s, where, { blocks: "skip" }).some((p) => p.kind === "math")).toBe(false);
    expect(plan(s, where).filter((p) => p.kind === "math")).toHaveLength(1);
  });
  it("a block with the cursor in it is styled as source by the rest, and not drawn by the field", () => {
    const s = EditorState.create({ doc: "$$\nx\n$$", extensions: [markdownSupport()], selection: { anchor: 4 } });
    ensureSyntaxTree(s, 8, 5000);
    const where = { ranges: s.selection.ranges, focused: true };
    expect(plan(s, where, { blocks: "only" })).toEqual([]);
    expect(plan(s, where, { blocks: "skip" }).map((p) => p.kind)).toEqual(["line", "line", "line"]);
  });
  it("a formula that runs over lines is not drawn in place from the plugin", () => {
    const s = EditorState.create({
      doc: "a $x\ny$ b\n\nlast",
      extensions: [markdownSupport()],
      selection: { anchor: 15 },
    });
    ensureSyntaxTree(s, s.doc.length, 5000);
    expect(
      plan(s, { ranges: s.selection.ranges, focused: true }, { blocks: "skip" }).some((p) => p.kind === "math"),
    ).toBe(false);
  });
});

describe("mermaid diagrams", () => {
  const diagrams = (source: string, scope?: Parameters<typeof plan>[2]) => {
    const at = source.indexOf("|");
    const doc = source.replace("|", "");
    const state = EditorState.create({
      doc,
      extensions: [markdownSupport()],
      selection: { anchor: at === -1 ? 0 : at },
    });
    ensureSyntaxTree(state, doc.length, 5000);
    return plan(state, { ranges: state.selection.ranges, focused: at !== -1 }, scope);
  };
  const fence = "```mermaid\nflowchart LR\n  A --> B\n```";

  it("a closed fence away from the cursor is one diagram piece over the whole fence", () => {
    const out = diagrams(`${fence}\n\n|after`);
    expect(out.filter((p) => p.kind === "diagram")).toEqual([
      { kind: "diagram", from: 0, to: fence.length, source: "flowchart LR\n  A --> B" },
    ]);
    // Drawn in place of the box: nothing else is said about its lines.
    expect(out.some((p) => p.kind === "line" || p.kind === "hide")).toBe(false);
  });
  it("shows its source, as a fenced box, while the cursor is anywhere in it", () => {
    for (const inside of [
      "```mermaid\nflow|chart LR\n  A --> B\n```",
      "|```mermaid\nflowchart LR\n  A --> B\n```",
      "```mermaid\nflowchart LR\n  A --> B\n```|",
    ]) {
      const out = diagrams(inside);
      expect(out.some((p) => p.kind === "diagram")).toBe(false);
      expect(out.filter((p) => p.kind === "line")).toHaveLength(4);
    }
  });
  it("is the state field's alone, like a block of maths", () => {
    const text = `${fence}\n\n|after`;
    expect(diagrams(text, { blocks: "only" }).map((p) => p.kind)).toEqual(["diagram"]);
    expect(diagrams(text, { blocks: "skip" })).toEqual([]);
    expect(diagrams("```mermaid\nA\n```\n\n|x", { blocks: "skip" }).some((p) => p.kind === "line")).toBe(false);
  });
  it("an unclosed, empty or other-language fence is not a diagram", () => {
    expect(diagrams("```mermaid\nflowchart LR\n\n|x").some((p) => p.kind === "diagram")).toBe(false);
    expect(diagrams("```mermaid\n```\n\n|x").some((p) => p.kind === "diagram")).toBe(false);
    expect(diagrams("```ts\nconst a = 1;\n```\n\n|x").some((p) => p.kind === "diagram")).toBe(false);
    // Left as a box when it is not drawn, in every mode.
    expect(diagrams("```ts\nconst a = 1;\n```\n\n|x", { blocks: "skip" }).some((p) => p.kind === "line")).toBe(true);
  });
  it("an editor without the focus draws it", () => {
    expect(pieces(`${fence}`, false).out.filter((p) => p.kind === "diagram")).toHaveLength(1);
  });
});

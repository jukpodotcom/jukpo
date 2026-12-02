// @vitest-environment jsdom
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Line, Prose, missingMarks } from "./Prose";
import { parse } from "./parse";

/** The markup as the learner sees it: without the leaf wrappers a selection reads its place from (`leafAt`). */
function markup(el: ReactElement): string {
  const t = document.createElement("template");
  t.innerHTML = renderToStaticMarkup(el);
  for (const leaf of t.content.querySelectorAll("span[data-leaf]")) leaf.replaceWith(...leaf.childNodes);
  return t.innerHTML;
}
const html = (text: string, marks: string[] = []) =>
  markup(createElement(Prose, { text, marks: marks.map((quote, i) => ({ id: `e_${i}`, quote, noted: false })) }));

describe("what the renderer draws", () => {
  it("a diagram's caption: a paragraph wholly in italics right after it, and nowhere else", () => {
    expect(parse("```mermaid\nflowchart LR\nA-->B\n```\n\n*Notice the arrow.*")).toEqual([
      { t: "diagram", v: "flowchart LR\nA-->B", caption: [{ t: "text", v: "Notice the arrow." }] },
    ]);
    expect(html("```mermaid\nflowchart LR\nA-->B\n```\n\n*Notice the arrow.*")).toMatch(
      /<figcaption data-testid="diagram-caption"[^>]*>Notice the arrow\.<\/figcaption>/,
    );
    expect(parse("Text.\n\n*Just italics.*")[1]).toEqual({
      t: "p",
      c: [{ t: "em", c: [{ t: "text", v: "Just italics." }] }],
    });
    expect(parse("```mermaid\nflowchart LR\nA-->B\n```\n\n*Partly* italic.")).toHaveLength(2);
  });
  it("a key idea: a quote that begins with a bold Key idea, the label drawn by the page", () => {
    expect(parse("> **Key idea:** One node leads.")).toEqual([
      { t: "key", c: [{ t: "p", c: [{ t: "text", v: "One node leads." }] }] },
    ]);
    expect(parse("> **Key idea**: One node leads.")[0]).toMatchObject({ t: "key" });
    const out = html("> **Key idea:** One node leads.");
    expect(out).toContain('data-testid="key-idea"');
    expect(out).toContain(">Key idea</span>");
    expect(out).not.toContain("<blockquote");
    expect(parse("> **Note:** a quote.")[0]).toMatchObject({ t: "quote" });
  });

  it("paragraphs, bold, italic and code", () => {
    const out = html("One **bold** and *slanted* and `code`.\n\nTwo.");
    expect(out).toContain("<strong>bold</strong>");
    expect(out).toContain("<em>slanted</em>");
    expect(out).toContain("<code");
    expect(out.match(/<p>/g)).toHaveLength(2);
  });
  it("lists, and steps a model ran together are set on their own lines first", () => {
    expect(html("- a\n- b")).toContain("<ul");
    expect(html("1. a\n2. b")).toContain("<ol");
    expect(html("Do this: 1. open it 2. close it 3. leave")).toMatch(/<ol[^>]*>.*<li>.*open it.*<li>.*close it/);
  });
  it("headings of every level become one small heading, quotes a quote", () => {
    for (const h of ["# a", "## a", "### a"]) expect(html(h), h).toMatch(/<h3[^>]*>a<\/h3>/);
    expect(html("> said")).toContain("<blockquote");
  });
  it("a table", () => {
    const out = html("| Light | Absorbed |\n| --- | --- |\n| Red | **yes** |");
    expect(out).toContain("<table");
    expect(out).toMatch(/<th[^>]*>.*Light/);
    expect(out).toMatch(/<td[^>]*>.*<strong>yes<\/strong>/);
  });
  it("maths inline and displayed, as their source until drawn; prices are not maths", () => {
    expect(html("A photon is $E=h\\nu$.")).toContain('data-testid="math"');
    expect(html("$$\nx^2\n$$")).toContain('data-testid="math-block"');
    expect(html("It costs $5 and $6.")).not.toContain("math");
    expect(parse("$$x$$")).toEqual([{ t: "mathblock", tex: "x" }]);
  });
  it("a code fence, with its language, and a diagram fence apart from it", () => {
    expect(html("```python\nprint(1)\n```")).toContain('data-lang="python"');
    expect(parse("```mermaid\nflowchart TD\nA-->B\n```")).toEqual([{ t: "diagram", v: "flowchart TD\nA-->B" }]);
    // A fence left open still ends as a block, not as the rest of the card.
    expect(parse("```js\nx")).toEqual([{ t: "code", lang: "js", v: "x" }]);
  });
  it("a line inside a button: inline markup drawn, a block left as text", () => {
    expect(renderToStaticMarkup(createElement(Line, { text: "Use `x` **now**" }))).toContain("<strong>now</strong>");
    expect(renderToStaticMarkup(createElement(Line, { text: "- a\n- b" }))).not.toContain("<ul");
  });
});

describe("highlights", () => {
  it("are marked in paragraphs, list items and table cells, and not in code", () => {
    expect(html("The ring moves keys.", ["moves keys"])).toContain('<mark data-testid="highlight"');
    expect(html("- one fact\n- other", ["one fact"])).toContain("<mark");
    expect(html("| a |\n| - |\n| the cell |", ["the cell"])).toContain("<mark");
    expect(html("```\nthe code\n```", ["the code"])).not.toContain("<mark");
    // A passage that crosses a line break of the source is still found.
    expect(html("the ring moves\nkeys on a join", ["moves keys"])).toContain("<mark");
  });

  it("cross bold words and paragraphs, each piece saying its highlight, the first reachable by the keyboard", () => {
    const out = html("On a **ring**, each key.\n\nEvery key stays.", ["a ring, each key. Every"]);
    expect(out.match(/<mark /g)).toHaveLength(4);
    expect(out.match(/data-highlight="e_0"/g)).toHaveLength(4);
    expect(out.match(/tabindex="0"/g)).toHaveLength(1);
    expect(out).toMatch(/<strong><mark [^>]*>ring<\/mark><\/strong>/);
  });
  it("show a sign after one with words beside it, and say which the text cannot show", () => {
    const out = markup(
      createElement(Prose, { text: "The ring moves keys.", marks: [{ id: "e_1", quote: "ring moves", noted: true }] }),
    );
    expect(out).toMatch(/ring moves<\/mark><span data-testid="note-sign"/);
    expect(
      missingMarks("The ring moves keys. $x$", [
        { id: "a", quote: "moves keys", noted: false },
        { id: "b", quote: "absent", noted: false },
      ]),
    ).toEqual(["b"]);
  });
});

describe("nothing a model writes acts", () => {
  const bad = [
    "<script>alert(1)</script>",
    '<img src="https://evil.example/x.png" onerror="alert(1)">',
    "<iframe src='https://evil.example'></iframe>",
    '<a href="javascript:alert(1)">x</a>',
    "[x](javascript:alert(1))",
    "[x](https://evil.example)",
    "<https://evil.example>",
    "![x](https://evil.example/x.png)",
    "![x](javascript:alert(1))",
    '<svg onload="alert(1)"><script>1</script></svg>',
    '<div style="background:url(https://evil.example)">x</div>',
    '```mermaid\nflowchart TD\n  A --> B\n  click A callback "alert(1)"\n```',
    "| <img src=x onerror=alert(1)> |\n| - |\n| [a](javascript:1) |",
    "- <b onclick=1>x</b>\n- ![a](http://e.com/a.png)",
  ];
  it("is drawn as text or not at all: no element that loads, navigates or listens", () => {
    for (const text of bad) {
      const out = html(text);
      expect(out, text).not.toMatch(/<(script|img|iframe|svg|a|style|object|embed|link|form|input)[\s>/]/i);
      // Attributes of the real tags (what the text says about itself is escaped, as &lt;).
      expect(out, text).not.toMatch(/<[^>]*\s(on[a-z]+|href|src|srcset|action|style)\s*=/i);
    }
  });
  it("shows the words of a link and the description of an image, never their addresses", () => {
    expect(html("[the site](https://evil.example)")).toContain("the site");
    expect(html("[the site](https://evil.example)")).not.toContain("evil.example");
    expect(html("![a ring of keys](https://evil.example/r.png)")).toContain("a ring of keys");
    expect(html("![a ring of keys](https://evil.example/r.png)")).not.toContain("evil.example");
  });
  it("shows raw HTML as the text it was", () => {
    expect(html("<b>x</b>")).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

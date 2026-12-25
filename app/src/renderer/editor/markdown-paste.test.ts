// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { markdownToContent } from "./markdown-paste";
import { after, noteEditor, noteSummary, paste } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

const paragraph = (...content: object[]) => ({ type: "paragraph", content });
const text = (value: string, ...marks: string[]) => ({
  type: "text",
  text: value,
  ...(marks.length > 0 ? { marks: marks.map((type) => ({ type })) } : {}),
});

describe("markdownToContent", () => {
  it.each([
    "",
    "Just a sentence.",
    "Two paragraphs.\n\nOf plain text.",
    "Read https://example.com/docs today",
    "5 * 3 * 2 = 30, roughly ~5 minutes",
    "<div>not markdown</div>",
    "    indented like code, but only prose",
    "line one  \nline two",
  ])("leaves plain text %j to the ordinary paste", (pasted) => {
    expect(markdownToContent(pasted)).toBeUndefined();
  });

  it("makes headings of every level", () => {
    const pasted = ["# One", "## Two", "### Three", "#### Four", "##### Five", "###### Six"].join("\n");
    expect(markdownToContent(pasted)).toEqual(
      ["One", "Two", "Three", "Four", "Five", "Six"].map((words, index) => ({
        type: "heading",
        attrs: { level: index + 1 },
        content: [text(words)],
      })),
    );
  });

  it("makes dividers and hard breaks", () => {
    expect(markdownToContent("Above\n\n---\n\n***\n\nOne\\\nTwo")).toEqual([
      paragraph(text("Above")),
      { type: "horizontalRule" },
      { type: "horizontalRule" },
      paragraph(text("One"), { type: "hardBreak" }, text("Two")),
    ]);
  });

  it("marks bold, italic, strikethrough, code, and highlights", () => {
    expect(markdownToContent("**b** *i* ***bi*** ~~s~~ `c` ==h==")).toEqual([
      paragraph(
        text("b", "bold"),
        text(" "),
        text("i", "italic"),
        text(" "),
        { type: "text", text: "bi", marks: [{ type: "italic" }, { type: "bold" }] },
        text(" "),
        text("s", "strike"),
        text(" "),
        text("c", "code"),
        text(" "),
        { type: "text", text: "h", marks: [{ type: "highlight" }] },
      ),
    ]);
  });

  it("links only https addresses, including reference links", () => {
    const pasted =
      "[web](https://example.com) [plain](http://example.com) [ref][id] [bad](javascript:alert(1))\n\n" +
      "[id]: https://example.org/ref";
    const link = (href: string) => ({ type: "link", attrs: { href } });
    expect(markdownToContent(pasted)).toEqual([
      paragraph(
        { type: "text", text: "web", marks: [link("https://example.com")] },
        text(" plain "),
        { type: "text", text: "ref", marks: [link("https://example.org/ref")] },
        text(" bad"),
      ),
    ]);
  });

  it("makes bullet, numbered, nested, and to-do lists", () => {
    const item = (words: string, ...more: object[]) => ({
      type: "listItem",
      content: [paragraph(text(words)), ...more],
    });
    expect(markdownToContent("- a\n  1. b\n  2. c\n* d\n\n3. e")).toEqual([
      {
        type: "bulletList",
        content: [item("a", { type: "orderedList", attrs: { start: 1 }, content: [item("b"), item("c")] })],
      },
      { type: "bulletList", content: [item("d")] },
      { type: "orderedList", attrs: { start: 3 }, content: [item("e")] },
    ]);
    const toDo = (status: string, words: string) => ({
      type: "taskItem",
      attrs: { checked: status === "done", status },
      content: [paragraph(text(words))],
    });
    expect(markdownToContent("- [x] done\n- [ ] to do\n- [-] dropped\n- [?] unsure\n- [X] also")).toEqual([
      {
        type: "taskList",
        content: [
          toDo("done", "done"),
          toDo("todo", "to do"),
          toDo("cancelled", "dropped"),
          toDo("question", "unsure"),
          toDo("done", "also"),
        ],
      },
    ]);
  });

  it("keeps every to-do's box in a list mixing to-dos and bullets, in order", () => {
    const toDo = (checked: boolean, words: string) => ({
      type: "taskItem",
      attrs: { checked, status: checked ? "done" : "todo" },
      content: [paragraph(text(words))],
    });
    const bullet = (words: string) => ({ type: "listItem", content: [paragraph(text(words))] });
    expect(markdownToContent("- [x] done\n- plain\n- [ ] open\n- [ ] later")).toEqual([
      { type: "taskList", content: [toDo(true, "done")] },
      { type: "bulletList", content: [bullet("plain")] },
      { type: "taskList", content: [toDo(false, "open"), toDo(false, "later")] },
    ]);
    expect(markdownToContent("3. one\n4. [x] two\n5. three")).toEqual([
      { type: "orderedList", attrs: { start: 3 }, content: [bullet("one")] },
      { type: "taskList", content: [toDo(true, "two")] },
      { type: "orderedList", attrs: { start: 5 }, content: [bullet("three")] },
    ]);
  });

  it("makes fenced code blocks with their language", () => {
    expect(markdownToContent("```bash\nnpm run verify\n```\n\n~~~\nplain\n~~~")).toEqual([
      { type: "codeBlock", attrs: { language: "bash" }, content: [text("npm run verify")] },
      { type: "codeBlock", attrs: { language: null }, content: [text("plain")] },
    ]);
  });

  it("makes quotes, nested quotes, and GitHub alerts as Callouts", () => {
    expect(markdownToContent("> outer\n>\n> > inner")).toEqual([
      {
        type: "blockquote",
        content: [paragraph(text("outer")), { type: "blockquote", content: [paragraph(text("inner"))] }],
      },
    ]);
    const callout = (calloutType: string, ...content: object[]) => ({
      type: "callout",
      attrs: { calloutType, title: "", fold: null },
      content,
    });
    expect(markdownToContent("> [!TIP]\n> Use **this**.")).toEqual([
      callout("tip", paragraph(text("Use "), text("this", "bold"), text("."))),
    ]);
    expect(markdownToContent("> [!note]")).toEqual([callout("note", { type: "paragraph" })]);
    const types = ["WARNING", "IMPORTANT", "CAUTION"].map(
      (kind) => markdownToContent(`> [!${kind}]\n> x`)?.[0]?.attrs?.calloutType,
    );
    expect(types).toEqual(["warning", "tip", "warning"]);
  });

  it("makes Obsidian callouts with their type, title, and fold, nested in each other", () => {
    expect(markdownToContent("> [!faq]- Why **not**?\n> Because.\n>\n> > [!example]+\n> > Inner")).toEqual([
      {
        type: "callout",
        attrs: { calloutType: "question", title: "Why not?", fold: "closed" },
        content: [
          paragraph(text("Because.")),
          {
            type: "callout",
            attrs: { calloutType: "example", title: "", fold: "open" },
            content: [paragraph(text("Inner"))],
          },
        ],
      },
    ]);
    const aliased = [
      "summary",
      "tldr",
      "hint",
      "check",
      "done",
      "help",
      "attention",
      "fail",
      "missing",
      "error",
      "cite",
    ];
    expect(aliased.map((name) => markdownToContent(`> [!${name}]\n> x`)?.[0]?.attrs?.calloutType)).toEqual([
      "abstract",
      "abstract",
      "tip",
      "success",
      "success",
      "question",
      "warning",
      "failure",
      "failure",
      "danger",
      "quote",
    ]);
    expect(markdownToContent("> [!recipe]\n> Bake")?.[0]?.attrs).toEqual({
      calloutType: "note",
      title: "Recipe",
      fold: null,
    });
  });

  it("makes toggles of <details>, written over several Blocks or on one line, and nested", () => {
    const toggle = (summary: string, open: boolean, ...content: object[]) => ({
      type: "details",
      attrs: { summary, open },
      content,
    });
    expect(
      markdownToContent(
        "<details open>\n<summary>Steps &amp; <b>notes</b></summary>\n\n- one\n\n" +
          "<details>\n<summary>Inner</summary>\n\n" +
          "Deep\n\n</details>\n\n</details>\n\nAfter",
      ),
    ).toEqual([
      toggle(
        "Steps & notes",
        true,
        { type: "bulletList", content: [{ type: "listItem", content: [paragraph(text("one"))] }] },
        toggle("Inner", false, paragraph(text("Deep"))),
      ),
      paragraph(text("After")),
    ]);
    expect(markdownToContent("<details><summary>Short</summary>Body **here**</details>")).toEqual([
      toggle("Short", false, paragraph(text("Body "), text("here", "bold"))),
    ]);
    expect(markdownToContent("<details><summary>A</summary>B</details>\nAfter")).toEqual([
      toggle("A", false, paragraph(text("B"))),
      paragraph(text("After")),
    ]);
    expect(
      markdownToContent("<details><summary>A</summary>One</details>\n<details open><summary>B</summary>Two</details>"),
    ).toEqual([toggle("A", false, paragraph(text("One"))), toggle("B", true, paragraph(text("Two")))]);
  });

  it("makes hidden comments of %% inline, across nested formatting, and as a Block", () => {
    expect(markdownToContent("Shown %%secret%% words")).toEqual([
      paragraph(text("Shown "), text("secret", "hiddenComment"), text(" words")),
    ]);
    expect(markdownToContent("%%secret **bold**%%")).toEqual([
      paragraph(text("secret ", "hiddenComment"), text("bold", "bold", "hiddenComment")),
    ]);
    expect(markdownToContent("This %%is 20% off%% today")).toEqual([
      paragraph(text("This "), text("is 20% off", "hiddenComment"), text(" today")),
    ]);
    expect(markdownToContent("Shown %%note `secret`%% end")).toEqual([
      paragraph(text("Shown "), text("note `secret`", "hiddenComment"), text(" end")),
    ]);
    expect(markdownToContent("Shown %%note ^[secret] [^1] ![img](https://example.com/a.png)%% end")).toEqual([
      paragraph(
        text("Shown "),
        text("note ^[secret] [^1] ![img](https://example.com/a.png)", "hiddenComment"),
        text(" end"),
      ),
    ]);
    expect(markdownToContent("%%\nFirst *draft*\n\nSecond\n%%\n\nAfter")).toEqual([
      {
        type: "hiddenCommentBlock",
        content: [paragraph(text("First "), text("draft", "italic")), paragraph(text("Second"))],
      },
      paragraph(text("After")),
    ]);
    expect(markdownToContent("%%\n- [ ] secret task\n%%\n\nAfter")).toEqual([
      { type: "hiddenCommentBlock", content: [paragraph(text("secret task"))] },
      paragraph(text("After")),
    ]);
    expect(markdownToContent("<details open>\n<summary>S</summary>\n\n%%\nsecret\n%%\n\n</details>")).toEqual([
      {
        type: "details",
        attrs: { summary: "S", open: true },
        content: [{ type: "hiddenCommentBlock", content: [paragraph(text("secret"))] }],
      },
    ]);
    expect(markdownToContent("> [!note]\n> %%\n> one\n>\n> two\n> %%")).toEqual([
      {
        type: "callout",
        attrs: { calloutType: "note", title: "", fold: null },
        content: [
          { type: "paragraph" },
          { type: "hiddenCommentBlock", content: [paragraph(text("one")), paragraph(text("two"))] },
        ],
      },
    ]);
    expect(markdownToContent("- ```md\n  %%\n  sample\n  %%\n  ```")).toEqual([
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              { type: "paragraph" },
              { type: "codeBlock", attrs: { language: "md" }, content: [text("%%\nsample\n%%")] },
            ],
          },
        ],
      },
    ]);
  });

  it("keeps mutually exclusive subscript and superscript marks apart when nested", () => {
    expect(markdownToContent("<sub><sup>x</sup></sub> and <sup><sub>y</sub></sup>")).toEqual([
      paragraph(text("x", "superscript"), text(" and "), text("y", "subscript")),
    ]);
  });

  it("makes footnotes of [^label], ^[words], and their definitions", () => {
    expect(markdownToContent("See [^1], [^nota], and ^[an aside].\n\n[^1]: First.\n\n    More.")).toEqual([
      paragraph(
        text("See "),
        { type: "footnoteRef", attrs: { label: "1" } },
        text(", "),
        { type: "footnoteRef", attrs: { label: "nota" } },
        text(", and "),
        { type: "footnoteRef", attrs: { inline: true, content: "an aside" } },
        text("."),
      ),
      { type: "footnoteDef", attrs: { label: "1" }, content: [paragraph(text("First.")), paragraph(text("More."))] },
    ]);
  });

  it("makes math of $...$ in a line and $$...$$ as a Block, on its own lines or one", () => {
    const math = (latex: string) => ({ type: "mathInline", attrs: { latex } });
    const block = (latex: string) => ({ type: "mathBlock", attrs: { latex } });
    const pasted = ["Area $\\pi r^2$ and $$x$$ here.", "", "$$", "\\sum_{i=1}^n i", "$$", "", "$$ E = mc^2 $$"];
    expect(markdownToContent(pasted.join("\n"))).toEqual([
      paragraph(text("Area "), math("\\pi r^2"), text(" and "), math("x"), text(" here.")),
      block("\\sum_{i=1}^n i"),
      block("E = mc^2"),
    ]);
  });

  it("keeps LaTeX escapes that Markdown would otherwise take", () => {
    expect(markdownToContent("Set $\\{a\\}\\,b_1*c*$ now")).toEqual([
      paragraph(text("Set "), { type: "mathInline", attrs: { latex: "\\{a\\}\\,b_1*c*" } }, text(" now")),
    ]);
  });

  it.each(["It costs $5 and $10 today.", "Pay $ 5 $ now", "Escaped \\$x\\$ stays"])(
    "leaves dollars Obsidian reads as words in %j to the ordinary paste",
    (pasted) => {
      expect(markdownToContent(pasted)).toBeUndefined();
    },
  );

  it("keeps dollars as words beside real Markdown", () => {
    expect(markdownToContent("**Price:** $5 and $10 and $x$5")).toEqual([
      paragraph(text("Price:", "bold"), text(" $5 and $10 and $x$5")),
    ]);
  });

  it("makes no math in code, in a hidden comment, or in a hidden comment Block", () => {
    expect(markdownToContent("`$x$` and %%$y$%%\n\n%%\n$$z$$\n%%\n\n```\n$$\nw\n$$\n```")).toEqual([
      paragraph(text("$x$", "code"), text(" and "), text("$y$", "hiddenComment")),
      { type: "hiddenCommentBlock", content: [paragraph(text("$$z$$"))] },
      { type: "codeBlock", attrs: { language: null }, content: [text("$$\nw\n$$")] },
    ]);
  });

  it("makes math in quotes, lists, and footnotes", () => {
    expect(markdownToContent("> $$\n> a\n> $$\n\n- $b$\n\n[^1]: $$c$$")).toEqual([
      { type: "blockquote", content: [{ type: "paragraph" }, { type: "mathBlock", attrs: { latex: "a" } }] },
      {
        type: "bulletList",
        content: [{ type: "listItem", content: [paragraph({ type: "mathInline", attrs: { latex: "b" } })] }],
      },
      {
        type: "footnoteDef",
        attrs: { label: "1" },
        content: [paragraph({ type: "mathInline", attrs: { latex: "c" } })],
      },
    ]);
  });

  it("makes tables with a header row, filling short rows", () => {
    const cell = (type: string, words?: string) => ({
      type,
      content: [words === undefined ? { type: "paragraph" } : paragraph(text(words))],
    });
    expect(markdownToContent("| A | B |\n| - | - |\n| 1 |")).toEqual([
      {
        type: "table",
        content: [
          { type: "tableRow", content: [cell("tableHeader", "A"), cell("tableHeader", "B")] },
          { type: "tableRow", content: [cell("tableCell", "1"), cell("tableCell")] },
        ],
      },
    ]);
  });

  it("makes web images Blocks of their own, linked or not", () => {
    const image = { type: "image", attrs: { src: "https://example.com/a.png", alt: "A" } };
    expect(markdownToContent("Look: ![A](https://example.com/a.png) here")).toEqual([
      paragraph(text("Look: ")),
      image,
      paragraph(text(" here")),
    ]);
    expect(markdownToContent("[![A](https://example.com/a.png)](https://example.com)")).toEqual([image]);
    expect(markdownToContent("# Title\n\n![](file:///etc/passwd)")).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Title")] },
      { type: "paragraph" },
    ]);
  });

  it("reads an Obsidian size after a web image's words", () => {
    const at = (alt: string, size: Record<string, unknown> = {}) => ({
      type: "image",
      attrs: { src: "https://example.com/a.png", alt, ...size },
    });
    expect(markdownToContent("![Ridge|300](https://example.com/a.png)")).toEqual([
      at("Ridge", { width: 300, height: null }),
    ]);
    expect(markdownToContent("![Ridge|300x200](https://example.com/a.png)")).toEqual([
      at("Ridge", { width: 300, height: 200 }),
    ]);
    expect(markdownToContent("![|8](https://example.com/a.png)")).toEqual([at("", { width: 32, height: null })]);
    expect(markdownToContent("![a|b|5000x0](https://example.com/a.png)")).toEqual([
      at("a|b", { width: 4096, height: null }),
    ]);
    expect(markdownToContent("![Ridge|wide](https://example.com/a.png)")).toEqual([at("Ridge|wide")]);
    expect(markdownToContent("![Ridge|0](https://example.com/a.png)")).toEqual([at("Ridge")]);
  });

  it("keeps the alt text of an image no web address shows", () => {
    expect(markdownToContent("# Local\n\n![Ridge|300](./ridge.png)")).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Local")] },
      paragraph(text("Ridge")),
    ]);
    expect(markdownToContent("# Deploy\n\nSee ![the **deploy** diagram](./deploy.png) below")).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Deploy")] },
      paragraph(text("See the deploy diagram below")),
    ]);
    expect(markdownToContent("# Secret\n\n**![passwd](file:///etc/passwd)**")).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Secret")] },
      paragraph(text("passwd", "bold")),
    ]);
  });

  it("links a label to its first definition, as GitHub does", () => {
    const pasted = "[docs][Ref]\n\n[ref]: https://example.com/first\n[REF]: https://example.com/second";
    expect(markdownToContent(pasted)).toEqual([
      paragraph({
        type: "text",
        text: "docs",
        marks: [{ type: "link", attrs: { href: "https://example.com/first" } }],
      }),
    ]);
  });

  it("keeps currency, unclosed display fences, escaped dollars, and hidden math delimiters intact", () => {
    expect(markdownToContent("Pay $5 for $x$")).toEqual([
      paragraph(text("Pay $5 for "), { type: "mathInline", attrs: { latex: "x" } }),
    ]);
    expect(markdownToContent("$5 and **bold** for $10")).toEqual([
      paragraph(text("$5 and "), text("bold", "bold"), text(" for $10")),
    ]);
    expect(markdownToContent("$\\text{price: \\$5}$ and \\$x$")).toEqual([
      paragraph({ type: "mathInline", attrs: { latex: "\\text{price: \\$5}" } }, text(" and $x$")),
    ]);
    expect(markdownToContent("$$ Budget\n\n# Heading")).toEqual([
      paragraph(text("$$ Budget")),
      { type: "heading", attrs: { level: 1 }, content: [text("Heading")] },
    ]);
    expect(markdownToContent("$$\n\n```latex\n$$\na+b\n$$\n```")).toEqual([
      paragraph(text("$$")),
      { type: "codeBlock", attrs: { language: "latex" }, content: [text("$$\na+b\n$$")] },
    ]);
    expect(markdownToContent("~~~md\n> ~~~\n> $$x$$\n> ~~~\n~~~")).toEqual([
      { type: "codeBlock", attrs: { language: "md" }, content: [text("> ~~~\n> $$x$$\n> ~~~")] },
    ]);
    expect(markdownToContent("> ~~~\n> a\n~~~md\n$$x$$\n~~~")).toEqual([
      {
        type: "blockquote",
        content: [{ type: "paragraph" }, { type: "codeBlock", attrs: { language: null }, content: [text("a")] }],
      },
      { type: "codeBlock", attrs: { language: "md" }, content: [text("$$x$$")] },
    ]);
    expect(markdownToContent("%%\n> ~~~\n> draft\n%%\n\nvisible")).toEqual([
      { type: "hiddenCommentBlock", content: [paragraph(text("draft"))] },
      paragraph(text("visible")),
    ]);
    expect(markdownToContent("%%\n- > ~~~\n  > draft\n  > ~~~\n%%\n\nvisible")).toEqual([
      { type: "hiddenCommentBlock", content: [paragraph(text("draft"))] },
      paragraph(text("visible")),
    ]);
    expect(markdownToContent("- ~~~\n  a\n~~~\n$$x$$\n~~~")).toEqual([
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [{ type: "paragraph" }, { type: "codeBlock", attrs: { language: null }, content: [text("a")] }],
          },
        ],
      },
      { type: "codeBlock", attrs: { language: null }, content: [text("$$x$$")] },
    ]);
    expect(markdownToContent("%%\n- ~~~\n  draft\n%%\n\nvisible")).toEqual([
      { type: "hiddenCommentBlock", content: [paragraph(text("draft"))] },
      paragraph(text("visible")),
    ]);
    expect(markdownToContent("Footnote[^1]\n\n[^1]: ~~~md\n    $$x$$\n    ~~~")).toEqual([
      paragraph(text("Footnote"), { type: "footnoteRef", attrs: { label: "1" } }),
      { type: "footnoteDef", attrs: { label: "1" }, content: [paragraph(text("$$x$$"))] },
    ]);
    expect(markdownToContent("Footnote[^1]\n\n[^1]:~~~md\n    $$x$$\n    ~~~")).toEqual([
      paragraph(text("Footnote"), { type: "footnoteRef", attrs: { label: "1" } }),
      { type: "footnoteDef", attrs: { label: "1" }, content: [paragraph(text("$$x$$"))] },
    ]);
    expect(markdownToContent("- > ~~~\n  > $$x$$\n  > ~~~")).toEqual([
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              { type: "paragraph" },
              {
                type: "blockquote",
                content: [
                  { type: "paragraph" },
                  { type: "codeBlock", attrs: { language: null }, content: [text("$$x$$")] },
                ],
              },
            ],
          },
        ],
      },
    ]);
    expect(markdownToContent("- item\n  ~~~\n  a\n~~~\n$$x$$\n~~~")).toEqual([
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [paragraph(text("item")), { type: "codeBlock", attrs: { language: null }, content: [text("a")] }],
          },
        ],
      },
      { type: "codeBlock", attrs: { language: null }, content: [text("$$x$$")] },
    ]);
    expect(markdownToContent("%%\n- item\n  ~~~\n  draft\n%%\n\nvisible")).toEqual([
      { type: "hiddenCommentBlock", content: [paragraph(text("item")), paragraph(text("draft"))] },
      paragraph(text("visible")),
    ]);
    expect(markdownToContent("<details><summary>Code</summary>\n~~~md\n$$x$$\n~~~\n</details>\n\nAfter")).toEqual([
      {
        type: "details",
        attrs: { summary: "Code", open: false },
        content: [{ type: "codeBlock", attrs: { language: "md" }, content: [text("$$x$$")] }],
      },
      paragraph(text("After")),
    ]);
    expect(markdownToContent("<details/>")).toBeUndefined();
    expect(markdownToContent("[$x$ STRAẞE]\n\n[$x$ Straße]: https://example.com")).toEqual([
      paragraph({
        type: "text",
        text: "$x$ STRAẞE",
        marks: [{ type: "link", attrs: { href: "https://example.com" } }],
      }),
    ]);
    expect(markdownToContent("Text^[solve $x$] and ==solve $x$==")).toEqual([
      paragraph(
        text("Text"),
        { type: "footnoteRef", attrs: { inline: true, content: "solve $x$" } },
        text(" and "),
        text("solve ", "highlight"),
        { type: "mathInline", attrs: { latex: "x" } },
      ),
    ]);
    expect(markdownToContent("%%$$x$$%%")).toEqual([paragraph(text("$$x$$", "hiddenComment"))]);
    expect(markdownToContent("Pay $5 %%secret=$x$%%")).toEqual([
      paragraph(text("Pay $5 "), text("secret=$x$", "hiddenComment")),
    ]);
    expect(markdownToContent("Pay $5 `a=$x$ %%` %%secret=$x$%%")).toEqual([
      paragraph(text("Pay $5 "), text("a=$x$ %%", "code"), text(" "), text("secret=$x$", "hiddenComment")),
    ]);
    expect(markdownToContent("$$x %%secret%%$$")).toEqual([
      paragraph(text("$$x "), text("secret", "hiddenComment"), text("$$")),
    ]);
    expect(markdownToContent("$$\n%%\nsecret\n%%\n$$")).toEqual([
      paragraph(text("$$")),
      { type: "hiddenCommentBlock", content: [paragraph(text("secret"))] },
      paragraph(text("$$")),
    ]);
    expect(markdownToContent("Pay $5 https://example.com/a($x$)")).toBeUndefined();
    expect(markdownToContent("Pay $5 HTTPS://example.com/a($x$)")).toBeUndefined();
    expect(markdownToContent("[text][$X$]\n\n[$x$]: https://example.com")).toEqual([
      paragraph({ type: "text", text: "text", marks: [{ type: "link", attrs: { href: "https://example.com" } }] }),
    ]);
    expect(markdownToContent("Pay $5 [text][$X$]\n\n[$x$]: https://example.com")).toEqual([
      paragraph(text("Pay $5 "), {
        type: "text",
        text: "text",
        marks: [{ type: "link", attrs: { href: "https://example.com" } }],
      }),
    ]);
    expect(markdownToContent("[$x$][]\n\n[$x$]: https://example.com")).toEqual([
      paragraph({ type: "text", text: "$x$", marks: [{ type: "link", attrs: { href: "https://example.com" } }] }),
    ]);
    expect(markdownToContent("[$x$](https://example.com)")).toEqual([
      paragraph({ type: "text", text: "$x$", marks: [{ type: "link", attrs: { href: "https://example.com" } }] }),
    ]);
    expect(markdownToContent("Pay $5 [$x$](https://example.com)")).toEqual([
      paragraph(text("Pay $5 "), {
        type: "text",
        text: "$x$",
        marks: [{ type: "link", attrs: { href: "https://example.com" } }],
      }),
    ]);
    expect(markdownToContent("Pay $5 [$x$ [1]](https://example.com)")).toEqual([
      paragraph(text("Pay $5 "), {
        type: "text",
        text: "$x$ [1]",
        marks: [{ type: "link", attrs: { href: "https://example.com" } }],
      }),
    ]);
    expect(markdownToContent("Pay $5 [$x$ `]`](https://example.com)")).toEqual([
      paragraph(
        text("Pay $5 "),
        { type: "text", text: "$x$ ", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
        text("]", "code"),
      ),
    ]);
    expect(markdownToContent("Pay $5 ($x$)")).toEqual([
      paragraph(text("Pay $5 ("), { type: "mathInline", attrs: { latex: "x" } }, text(")")),
    ]);
    expect(markdownToContent("Pay $5 ($-1$)")).toEqual([
      paragraph(text("Pay $5 ("), { type: "mathInline", attrs: { latex: "-1" } }, text(")")),
    ]);
    expect(markdownToContent("Pay $5 (total=$x$)")).toEqual([
      paragraph(text("Pay $5 (total="), { type: "mathInline", attrs: { latex: "x" } }, text(")")),
    ]);
    expect(markdownToContent("Pay $5 **$x$**")).toEqual([
      paragraph(text("Pay $5 "), { type: "mathInline", attrs: { latex: "x" } }),
    ]);
    expect(markdownToContent("Pay $5. **$x$**")).toEqual([
      paragraph(text("Pay $5. "), { type: "mathInline", attrs: { latex: "x" } }),
    ]);
    expect(markdownToContent("[text][area units=$y$]\n\n[area\nunits=$y$]: https://example.com")).toEqual([
      paragraph({ type: "text", text: "text", marks: [{ type: "link", attrs: { href: "https://example.com" } }] }),
    ]);
    expect(markdownToContent("[area\nunits=$y$]\n\n[area units=$y$]: https://example.com")).toEqual([
      paragraph({
        type: "text",
        text: "area units=$y$",
        marks: [{ type: "link", attrs: { href: "https://example.com" } }],
      }),
    ]);
    expect(markdownToContent("> Pay $5 [area=$x$\n> units=$y$]\n\n[area=$x$ units=$y$]: https://example.com")).toEqual([
      {
        type: "blockquote",
        content: [
          paragraph(text("Pay $5 "), {
            type: "text",
            text: "area=$x$ units=$y$",
            marks: [{ type: "link", attrs: { href: "https://example.com" } }],
          }),
        ],
      },
    ]);
    expect(markdownToContent("$x'$+$y'$ and $5 + x'$")).toEqual([
      paragraph(
        { type: "mathInline", attrs: { latex: "x'" } },
        text("+"),
        { type: "mathInline", attrs: { latex: "y'" } },
        text(" and "),
        { type: "mathInline", attrs: { latex: "5 + x'" } },
      ),
    ]);
    expect(markdownToContent("Pay $5 [area=$x$\n](https://example.com)")).toEqual([
      paragraph(text("Pay $5 "), {
        type: "text",
        text: "area=$x$ ",
        marks: [{ type: "link", attrs: { href: "https://example.com" } }],
      }),
    ]);
    expect(markdownToContent("Pay $5 [area=$x$\nunits=$y$]\n\n[area=$x$ units=$y$]: https://example.com")).toEqual([
      paragraph(text("Pay $5 "), {
        type: "text",
        text: "area=$x$ units=$y$",
        marks: [{ type: "link", attrs: { href: "https://example.com" } }],
      }),
    ]);
    expect(markdownToContent("Evaluate $[A,B](x)$.")).toEqual([
      paragraph(text("Evaluate "), { type: "mathInline", attrs: { latex: "[A,B](x)" } }, text(".")),
    ]);
    expect(markdownToContent("Evaluate $A[i][j]$.")).toEqual([
      paragraph(text("Evaluate "), { type: "mathInline", attrs: { latex: "A[i][j]" } }, text(".")),
    ]);
    expect(markdownToContent("Evaluate $A[i][\\$]$.")).toEqual([
      paragraph(text("Evaluate "), { type: "mathInline", attrs: { latex: "A[i][\\$]" } }, text(".")),
    ]);
    expect(markdownToContent("> [text][$X$]\n>\n> [$x$]: https://example.com")).toEqual([
      {
        type: "blockquote",
        content: [
          paragraph({ type: "text", text: "text", marks: [{ type: "link", attrs: { href: "https://example.com" } }] }),
        ],
      },
    ]);
    expect(markdownToContent("[text][$X$]\n\n- [$x$]: https://example.com")).toEqual([
      paragraph({ type: "text", text: "text", marks: [{ type: "link", attrs: { href: "https://example.com" } }] }),
      { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph" }] }] },
    ]);
    expect(markdownToContent("**Lead** %%draft\n$$x$$\nend%%")).toEqual([
      paragraph(text("Lead", "bold"), text(" "), text("draft $$x$$ end", "hiddenComment")),
    ]);
    expect(markdownToContent("**Lead** %%draft `one\n%% two`\n$$x$$\nend%%")).toEqual([
      paragraph(text("Lead", "bold"), text(" "), text("draft `one\n%% two` $$x$$ end", "hiddenComment")),
    ]);
    expect(markdownToContent("text[^$x$]\n\n[^$x$]: Explanation")).toEqual([
      paragraph(text("text"), { type: "footnoteRef", attrs: { label: "$x$" } }),
      { type: "footnoteDef", attrs: { label: "$x$" }, content: [paragraph(text("Explanation"))] },
    ]);
    expect(markdownToContent("https://example.com/a($x$)")).toBeUndefined();
  });

  it("keeps literal $...$ intact in Callout titles, URLs, toggle summaries, image alt text, and multiline code", () => {
    const pasted = [
      "> [!note] For $x$",
      "> Body",
      "",
      "[price](https://example.com/$x$)",
      "",
      "<details><summary>For $x$</summary>",
      "",
      "Body",
      "",
      "</details>",
      "",
      "![alt $x$](https://example.com/a.png)",
      "",
      "`a\n$x$`",
    ].join("\n");
    const blocks = markdownToContent(pasted);
    expect(JSON.stringify(blocks)).not.toContain("JUKPOTOKEN");
    expect(blocks?.[0]).toEqual({
      type: "callout",
      attrs: { calloutType: "note", title: "For $x$", fold: null },
      content: [paragraph(text("Body"))],
    });
    expect(blocks?.[1]).toEqual(
      paragraph({ type: "text", text: "price", marks: [{ type: "link", attrs: { href: "https://example.com/$x$" } }] }),
    );
    expect(blocks?.[2]).toEqual({
      type: "details",
      attrs: { summary: "For $x$", open: false },
      content: [paragraph(text("Body"))],
    });
    expect(blocks?.[3]).toEqual({
      type: "image",
      attrs: { src: "https://example.com/a.png", alt: "alt $x$" },
    });
    expect(blocks?.[4]).toEqual(paragraph(text("a\n$x$", "code")));
  });

  it("drops raw HTML and comments, keeping keys, subscript, and superscript as marks", () => {
    expect(
      markdownToContent(
        '# Keys\n\n<!-- hidden -->\n\n<iframe src="https://evil.example"></iframe>\n\n' +
          "Press <kbd>Ctrl</kbd> and H<sub>2</sub>O, <span>x</span><sup>**2**</sup>",
      ),
    ).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Keys")] },
      paragraph(
        text("Press "),
        text("Ctrl", "kbd"),
        text(" and H"),
        text("2", "subscript"),
        text("O, x"),
        text("2", "superscript", "bold"),
      ),
    ]);
    expect(markdownToContent("H<sub>2</sub>O")).toEqual([paragraph(text("H"), text("2", "subscript"), text("O"))]);
  });

  it("ends a key left open with the line it is in", () => {
    expect(markdownToContent("# Keys\n\nPress <kbd>Ctrl\n\nThen **save** it")).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Keys")] },
      paragraph(text("Press "), text("Ctrl", "kbd")),
      paragraph(text("Then "), text("save", "bold"), text(" it")),
    ]);
  });

  it("parses Obsidian wikilinks with aliases, headings, and block IDs when resolved", () => {
    const resolve = (title: string) => (title === "Plan B" ? "id-plan" : undefined);
    expect(
      markdownToContent(
        "See [[Plan B]], [[Plan B|Alias]], [[Plan B#Goals]], [[#Local]], [[Plan B#^dec-1]], and [[Unknown]]",
        undefined,
        resolve,
      ),
    ).toEqual([
      paragraph(
        text("See "),
        { type: "noteMention", attrs: { note: "id-plan", alias: null, heading: null, blockId: null } },
        text(", "),
        { type: "noteMention", attrs: { note: "id-plan", alias: "Alias", heading: null, blockId: null } },
        text(", "),
        { type: "noteMention", attrs: { note: "id-plan", alias: null, heading: "Goals", blockId: null } },
        text(", "),
        { type: "noteMention", attrs: { note: null, alias: null, heading: "Local", blockId: null } },
        text(", "),
        { type: "noteMention", attrs: { note: "id-plan", alias: null, heading: null, blockId: "dec-1" } },
        text(", and [[Unknown]]"),
      ),
    ]);
    expect(markdownToContent("[[Unknown]]", undefined, resolve)).toBeUndefined();
    expect(markdownToContent("%%[[Plan B]]%% and `[[Plan B]]`", undefined, resolve)).toEqual([
      paragraph(text("[[Plan B]]", "hiddenComment"), text(" and "), text("[[Plan B]]", "code")),
    ]);
  });
});

describe("pasting Markdown", () => {
  const line = (words: string) => ({ type: "paragraph", content: [{ type: "text", text: words }] });

  it("puts a lone line's words into the line it lands in, without splitting it", () => {
    const { editor } = noteEditor([line("Hello  there")]);
    editor.commands.setTextSelection(after(editor, "Hello "));
    paste(editor, "**world**");
    expect(editor.getJSON().content).toEqual([paragraph(text("Hello "), text("world", "bold"), text(" there"))]);
  });

  it("still pastes several Blocks as Blocks", () => {
    const { editor } = noteEditor([line("Hello")]);
    editor.commands.setTextSelection(after(editor, "Hello"));
    paste(editor, "# Title\n\n**world**");
    const types = editor.getJSON().content?.map((block) => block.type);
    expect(types).toContain("heading");
  });

  it("pastes math and a Mermaid diagram as Blocks the editor draws", () => {
    const { editor } = noteEditor([line("")]);
    paste(editor, "Mass $m$\n\n$$\nE = mc^2\n$$\n\n```mermaid\nflowchart LR\n  A --> B\n```");
    expect(editor.getJSON().content?.slice(0, 3)).toEqual([
      paragraph(text("Mass "), { type: "mathInline", attrs: { latex: "m" } }),
      { type: "mathBlock", attrs: { latex: "E = mc^2" } },
      { type: "codeBlock", attrs: { language: "mermaid" }, content: [text("flowchart LR\n  A --> B")] },
    ]);
    expect(editor.view.dom.querySelectorAll("math")).toHaveLength(2);
    expect(editor.view.dom.querySelector(".mermaid-preview")).not.toBeNull();
  });

  it("keeps pasted math literal inside an existing hidden comment or inline code mark", () => {
    const { editor: hiddenEditor } = noteEditor([paragraph(text("draft", "hiddenComment"))]);
    hiddenEditor.commands.setTextSelection(after(hiddenEditor, "dr"));
    paste(hiddenEditor, "$z$");
    expect(hiddenEditor.getJSON().content).toEqual([paragraph(text("dr$z$aft", "hiddenComment"))]);

    const { editor: codeEditor } = noteEditor([paragraph(text("code", "code"))]);
    codeEditor.commands.setTextSelection(after(codeEditor, "co"));
    paste(codeEditor, "$z$");
    expect(codeEditor.getJSON().content).toEqual([paragraph(text("co$z$de", "code"))]);
  });

  it("parses pasted Obsidian transclusion embeds and leaves unresolved embeds as text", () => {
    const resolve = (title: string) => (title.toLowerCase() === "roadmap" ? "n-road" : undefined);
    const pasted = [
      "![[Roadmap]]",
      "![[Roadmap#Milestones]]",
      "![[Roadmap#^key-1]]",
      "![[#Local]]",
      "![[#^b1]]",
      "![[missing.png]]",
    ].join("\n\n");
    expect(markdownToContent(pasted, undefined, resolve)).toEqual([
      { type: "noteEmbed", attrs: { note: "n-road", heading: null, blockId: null } },
      { type: "noteEmbed", attrs: { note: "n-road", heading: "Milestones", blockId: null } },
      { type: "noteEmbed", attrs: { note: "n-road", heading: null, blockId: "key-1" } },
      { type: "noteEmbed", attrs: { note: null, heading: "Local", blockId: null } },
      { type: "noteEmbed", attrs: { note: null, heading: null, blockId: "b1" } },
      paragraph(text("![[missing.png]]")),
    ]);
    // Hidden comment blocks keep `![[...]]` literal, and table cells degrade embeds to inline mentions.
    expect(markdownToContent("%%\n![[Roadmap]]\n%%", undefined, resolve)).toEqual([
      { type: "hiddenCommentBlock", content: [paragraph(text("![[Roadmap]]"))] },
    ]);
    const cell = { type: "tableCell", content: [paragraph(text("cell"))] };
    const { editor } = noteEditor(
      [{ type: "table", content: [{ type: "tableRow", content: [cell] }] }],
      [noteSummary("3b9f2c1e-8d4a-4f6b-9c2d-1e5f7a8b9c0d", "Roadmap")],
    );
    editor.commands.setTextSelection(after(editor, "cell"));
    paste(editor, "![[Roadmap]]");
    expect(JSON.stringify(editor.getJSON())).toContain("noteMention");
    expect(JSON.stringify(editor.getJSON())).not.toContain("noteEmbed");
  });
});

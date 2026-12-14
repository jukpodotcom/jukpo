import { describe, expect, it } from "vitest";
import { markdownToContent } from "./markdown-paste";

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
        { type: "text", text: "h", marks: [{ type: "highlight", attrs: { color: "amber" } }] },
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
    expect(markdownToContent("- [x] done\n- [ ] to do")).toEqual([
      {
        type: "taskList",
        content: [
          { type: "taskItem", attrs: { checked: true }, content: [paragraph(text("done"))] },
          { type: "taskItem", attrs: { checked: false }, content: [paragraph(text("to do"))] },
        ],
      },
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
    const callout = (icon: string, ...content: object[]) => ({ type: "callout", attrs: { icon }, content });
    expect(markdownToContent("> [!TIP]\n> Use **this**.")).toEqual([
      callout("💡", paragraph(text("Use "), text("this", "bold"), text("."))),
    ]);
    expect(markdownToContent("> [!note]")).toEqual([callout("ℹ️", { type: "paragraph" })]);
    const icons = ["WARNING", "IMPORTANT", "CAUTION"].map(
      (kind) => markdownToContent(`> [!${kind}]\n> x`)?.[0]?.attrs?.icon,
    );
    expect(icons).toEqual(["⚠️", "❗", "🔥"]);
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
    expect(markdownToContent("# Title\n\n![A](file:///etc/passwd)")).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Title")] },
      { type: "paragraph" },
    ]);
  });

  it("drops raw HTML and comments, keeping keys as inline code", () => {
    expect(
      markdownToContent(
        '# Keys\n\n<!-- hidden -->\n\n<iframe src="https://evil.example"></iframe>\n\n' +
          "Press <kbd>Ctrl</kbd> and H<sub>2</sub>O",
      ),
    ).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Keys")] },
      paragraph(text("Press "), text("Ctrl", "code"), text(" and H2O")),
    ]);
  });
});

// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { markdownToContent } from "./markdown-paste";
import { after, noteEditor, paste } from "./test-editor";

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

  it("keeps every to-do's box in a list mixing to-dos and bullets, in order", () => {
    const toDo = (checked: boolean, words: string) => ({
      type: "taskItem",
      attrs: { checked },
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
    expect(markdownToContent("# Title\n\n![](file:///etc/passwd)")).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Title")] },
      { type: "paragraph" },
    ]);
  });

  it("keeps the alt text of an image no web address shows", () => {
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

  it("ends a key left open with the line it is in", () => {
    expect(markdownToContent("# Keys\n\nPress <kbd>Ctrl\n\nThen **save** it")).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Keys")] },
      paragraph(text("Press "), text("Ctrl", "code")),
      paragraph(text("Then "), text("save", "bold"), text(" it")),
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
});

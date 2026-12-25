import { emptyNoteState, NoteDoc, type BlockJson } from "@jukpo/core/note-doc";
import { describe, expect, it } from "vitest";
import type { RefusedNoteEdit } from "../bridge";
import { markdownToContent } from "./editor/markdown-paste";
import { refusedEditsMarkdown } from "./export-markdown";

function pageState(edit: (doc: NoteDoc) => void): Uint8Array {
  const doc = new NoteDoc(emptyNoteState);
  try {
    edit(doc);
    return doc.state;
  } finally {
    doc.destroy();
  }
}

type Marked = string | { type: string; attrs?: Record<string, unknown> };

const text = (value: string, ...marks: Marked[]): BlockJson => ({
  type: "text",
  text: value,
  ...(marks.length > 0 ? { marks: marks.map((mark) => (typeof mark === "string" ? { type: mark } : mark)) } : {}),
});
const paragraph = (...content: BlockJson[]): BlockJson => ({ type: "paragraph", content });
const node = (type: string, content: BlockJson[] = [], attrs?: Record<string, unknown>): BlockJson => ({
  type,
  content,
  ...(attrs === undefined ? {} : { attrs }),
});
const item = (...content: BlockJson[]) => node("listItem", content);
const toDo = (checked: boolean, ...content: BlockJson[]) => node("taskItem", content, { checked });
const callout = (calloutType: string, title: string, fold: string | null) => ({ calloutType, title, fold });
const footnote = (attrs: Record<string, unknown>): BlockJson => ({ type: "footnoteRef", attrs });

function renderOne(
  state: Uint8Array,
  fallbackTitle = "",
  noteTitles?: ReadonlyMap<string, string>,
): { title: string; filename: string; markdown: string } {
  const [page] = refusedEditsMarkdown(
    "Notes",
    [{ noteId: "n0", title: fallbackTitle, state, reason: "read-only" }],
    noteTitles,
  ).pages;
  if (page === undefined) throw new Error("Expected rendered page");
  return { title: page.title, filename: page.filename, markdown: page.markdown };
}

function body(...blocks: BlockJson[]): string {
  const { markdown } = renderOne(
    pageState((doc) => {
      doc.title = "T";
      doc.blocks = blocks;
    }),
  );
  return markdown.replace(/^# T\n\n?/, "").replace(/\n$/, "");
}

describe("refusedEditsMarkdown single-page rendering", () => {
  it("writes the title as a heading and leaves frontmatter out without properties", () => {
    const state = pageState((doc) => {
      doc.title = "  Trip plan ";
      doc.blocks = [paragraph(text("Pack light."))];
    });
    expect(renderOne(state)).toEqual({
      title: "Trip plan",
      filename: "Trip plan.md",
      markdown: "# Trip plan\n\nPack light.\n",
    });
  });

  it("falls back to the given title, then to Untitled", () => {
    expect(renderOne(emptyNoteState, " Saved title ")).toEqual({
      title: "Saved title",
      filename: "Saved title.md",
      markdown: "# Saved title\n",
    });
    expect(renderOne(emptyNoteState, "  ").title).toBe("Untitled");
    expect(renderOne(emptyNoteState).filename).toBe("Untitled.md");
  });

  it("writes every property type as YAML frontmatter", () => {
    const state = pageState((doc) => {
      doc.title = "Props";
      doc.setProperty("status", { type: "text", value: "In progress" });
      doc.setProperty("note", { type: "text", value: "a: b #c" });
      doc.setProperty("flag", { type: "text", value: "yes" });
      doc.setProperty("count", { type: "number", value: 3.5 });
      doc.setProperty("empty", { type: "number", value: null });
      doc.setProperty("done", { type: "checkbox", value: true });
      doc.setProperty("due", { type: "date", value: "2026-12-16" });
      doc.setProperty("later", { type: "date", value: null });
      doc.setProperty("aliases", { type: "list", value: ["One", "two: 2"] });
      doc.setProperty("tags", { type: "tags", value: ["work"] });
      doc.setProperty("none", { type: "list", value: [] });
      doc.setProperty("parent", { type: "page", value: "note-1" });
      doc.setProperty("Due date", { type: "text", value: "" });
    });
    expect(renderOne(state).markdown).toBe(
      [
        "---",
        "aliases:",
        "  - One",
        '  - "two: 2"',
        "count: 3.5",
        "done: true",
        "due: 2026-12-16",
        'Due date: ""',
        "empty:",
        'flag: "yes"',
        "later:",
        "none: []",
        'note: "a: b #c"',
        'parent: "[[note-1]]"',
        "status: In progress",
        "tags:",
        "  - work",
        "---",
        "",
        "# Props",
        "",
      ].join("\n"),
    );
  });

  it("writes headings, rules, and quotes", () => {
    expect(
      body(
        node("heading", [text("Top")], { level: 1 }),
        node("heading", [text("Deep")], { level: 6 }),
        node("horizontalRule"),
        node("blockquote", [paragraph(text("Quoted")), paragraph(text("Again"))]),
      ),
    ).toBe("# Top\n\n###### Deep\n\n---\n\n> Quoted\n>\n> Again");
  });

  it("writes nested bullet, numbered, and to-do lists", () => {
    expect(
      body(
        node("bulletList", [
          item(paragraph(text("One")), node("bulletList", [item(paragraph(text("Inner")))])),
          item(paragraph(text("Two"))),
        ]),
        node("orderedList", [item(paragraph(text("Third"))), item(paragraph(text("Fourth")))], { start: 3 }),
        node("taskList", [
          toDo(true, paragraph(text("Done"))),
          toDo(false, paragraph(text("Open")), node("taskList", [toDo(false, paragraph(text("Sub")))])),
        ]),
      ),
    ).toBe(
      ["- One", "  - Inner", "- Two", "", "3. Third", "4. Fourth", "", "- [x] Done", "- [ ] Open", "  - [ ] Sub"].join(
        "\n",
      ),
    );
  });

  it("writes Callouts as Obsidian callouts with their type, title, and fold, nested in each other", () => {
    const callout = (attrs: Record<string, unknown>, ...content: BlockJson[]) => node("callout", content, attrs);
    expect(body(callout({ calloutType: "warning" }, paragraph(text("Careful"))))).toBe("> [!warning]\n> Careful");
    expect(
      body(
        callout(
          { calloutType: "question", title: "Why *not*?", fold: "closed" },
          paragraph(text("Because")),
          callout({ calloutType: "example", fold: "open" }, paragraph(text("Inner"))),
        ),
      ),
    ).toBe("> [!question]- Why \\*not\\*?\n> Because\n>\n> > [!example]+\n> > Inner");
  });

  it("writes a Callout from before types by the type its emoji stands for", () => {
    expect(body(node("callout", [paragraph(text("Careful"))], { icon: "⚠️" }))).toBe("> [!warning]\n> Careful");
    expect(body(node("callout", [paragraph(text("Pinned")), paragraph(text("Two"))], { icon: "📌" }))).toBe(
      "> [!note]\n> Pinned\n>\n> Two",
    );
    expect(body(node("callout", [paragraph(text("Odd"))], { icon: "🦄" }))).toBe("> [!note]\n> Odd");
  });

  it("writes toggles as <details>, open only when they are", () => {
    expect(
      body(
        node("details", [paragraph(text("Body"))], { summary: "More <info>", open: true }),
        node("details", [paragraph(text("Folded"))], { summary: "", open: false }),
      ),
    ).toBe(
      [
        "<details open>\n<summary>More &lt;info&gt;</summary>\n\nBody\n\n</details>",
        "<details>\n<summary></summary>\n\nFolded\n\n</details>",
      ].join("\n\n"),
    );
  });

  it("writes every to-do status between its brackets", () => {
    const status = (attrs: Record<string, unknown>, words: string) => node("taskItem", [paragraph(text(words))], attrs);
    expect(
      body(
        node("taskList", [
          status({ checked: false, status: "todo" }, "Open"),
          status({ checked: true, status: "done" }, "Done"),
          status({ checked: false, status: "cancelled" }, "Dropped"),
          status({ checked: false, status: "question" }, "Unsure"),
          status({ checked: true }, "Ticked elsewhere"),
        ]),
      ),
    ).toBe(["- [ ] Open", "- [x] Done", "- [-] Dropped", "- [?] Unsure", "- [x] Ticked elsewhere"].join("\n"));
  });

  it("writes keys, subscript, superscript, and hidden comments", () => {
    expect(
      body(
        paragraph(
          text("Ctrl", "kbd"),
          text(" H"),
          text("2", "subscript"),
          text("O x"),
          text("2", "superscript"),
          text(" "),
          text("secret ", "hiddenComment"),
          text("bold", "hiddenComment", "bold"),
          text(" 100%% sure"),
        ),
        node("hiddenCommentBlock", [paragraph(text("Draft")), paragraph(text("More"))]),
      ),
    ).toBe("<kbd>Ctrl</kbd> H<sub>2</sub>O x<sup>2</sup> %%secret **bold**%% 100\\%\\% sure\n\n%%\nDraft\n\nMore\n%%");
  });

  it("writes Obsidian's Blocks so a paste of the Markdown brings the same Blocks back", () => {
    const blocks: BlockJson[] = [
      node(
        "callout",
        [paragraph(text("Body")), node("callout", [paragraph(text("Inner"))], callout("tip", "", "open"))],
        {
          ...callout("danger", "Heads up", "closed"),
        },
      ),
      node("details", [paragraph(text("Folded"))], { summary: "More", open: false }),
      node("taskList", [
        node("taskItem", [paragraph(text("Dropped"))], { checked: false, status: "cancelled" }),
        node("taskItem", [paragraph(text("Unsure"))], { checked: false, status: "question" }),
      ]),
      paragraph(
        text("Ctrl", "kbd"),
        text(" x"),
        text("2", "superscript"),
        text(" "),
        text("hidden", "hiddenComment"),
        text(" see"),
        footnote({ label: "1" }),
        footnote({ inline: true, content: "aside" }),
      ),
      node("hiddenCommentBlock", [paragraph(text("Draft"))]),
      node("footnoteDef", [paragraph(text("First."))], { label: "1" }),
      paragraph(text("Costs $5 and "), { type: "mathInline", attrs: { latex: "\\frac{a}{b}" } }, text(" or $x$")),
      { type: "mathBlock", attrs: { latex: "\\sum_{i=1}^n i\n\\{x\\}" } },
      node("codeBlock", [text("flowchart LR\n  A --> B")], { language: "mermaid" }),
    ];
    expect(markdownToContent(body(...blocks))).toEqual(blocks);
  });

  it("writes math as Obsidian does, $ in a line and $$ around a Block", () => {
    expect(
      body(
        paragraph(text("Area "), { type: "mathInline", attrs: { latex: "\\pi r^2" } }, text(".")),
        { type: "mathBlock", attrs: { latex: "E = mc^2" } },
        { type: "mathBlock", attrs: { latex: "" } },
      ),
    ).toBe("Area $\\pi r^2$.\n\n$$\nE = mc^2\n$$\n\n$$\n$$");
  });

  it("writes a Mermaid diagram as its fenced source", () => {
    expect(body(node("codeBlock", [text("flowchart LR\n  A --> B")], { language: "mermaid" }))).toBe(
      "```mermaid\nflowchart LR\n  A --> B\n```",
    );
  });

  it("writes footnote references, inline footnotes, and definitions", () => {
    expect(
      body(
        paragraph(
          text("See"),
          footnote({ label: "1" }),
          text(" and"),
          footnote({ inline: true, content: "an [aside]" }),
        ),
        node("footnoteDef", [paragraph(text("First.")), paragraph(text("More."))], { label: "1" }),
      ),
    ).toBe("See[^1] and^[an \\[aside\\]]\n\n[^1]: First.\n\n    More.");
  });

  it("disambiguates concurrent footnotes that share a label but have distinct ids", () => {
    expect(
      body(
        paragraph(text("A"), footnote({ label: "1", id: "fn-a" }), text(" B"), footnote({ label: "1", id: "fn-b" })),
        node("footnoteDef", [paragraph(text("From A"))], { label: "1", id: "fn-a" }),
        node("footnoteDef", [paragraph(text("From B"))], { label: "1", id: "fn-b" }),
      ),
    ).toBe("A[^1] B[^2]\n\n[^1]: From A\n\n[^2]: From B");
  });

  it("keeps a manually typed re-citation [^1] linked to an id-backed footnote without renumbering", () => {
    expect(
      body(
        paragraph(text("First"), footnote({ label: "1", id: "fn-a" }), text(" again"), footnote({ label: "1" })),
        node("footnoteDef", [paragraph(text("Shared"))], { label: "1", id: "fn-a" }),
      ),
    ).toBe("First[^1] again[^1]\n\n[^1]: Shared");
  });

  it("fences code with its language, lengthening the fence past backticks inside", () => {
    expect(body(node("codeBlock", [text("const a = 1;\n*b*")], { language: "ts" }))).toBe(
      "```ts\nconst a = 1;\n*b*\n```",
    );
    expect(body(node("codeBlock", [text("```\ninner\n```")]))).toBe("````\n```\ninner\n```\n````");
  });

  it("writes tables as pipe tables with the first row as header", () => {
    const cell = (type: string, ...content: BlockJson[]) => node(type, content);
    expect(
      body(
        node("table", [
          node("tableRow", [cell("tableHeader", paragraph(text("Name"))), cell("tableHeader", paragraph(text("A|B")))]),
          node("tableRow", [
            cell("tableCell", paragraph(text("x"), node("hardBreak"), text("y"))),
            cell("tableCell", paragraph(text("1")), paragraph(text("2"))),
          ]),
          node("tableRow", [cell("tableCell", paragraph(text("only")))]),
        ]),
      ),
    ).toBe(["| Name | A\\|B |", "| --- | --- |", "| x<br>y | 1<br>2 |", "| only |  |"].join("\n"));
  });

  it("writes web images, Attachment images and files, and Page links", () => {
    expect(
      body(
        node("image", [], { src: "https://example.com/a (1).png", alt: "A [cat]" }),
        node("image", [], { attachment: "att-1", alt: "Diagram" }),
        node("image", [], { attachment: "att-2" }),
        node("file", [], { attachment: "att-3", name: "report|v2.pdf", mime: "application/pdf", size: 3 }),
        node("noteLink", [], { note: "note-9" }),
        paragraph(text("See "), node("noteMention", [], { note: "note-7" }), text(" next")),
      ),
    ).toBe(
      [
        "![A \\[cat\\]](https://example.com/a%20%281%29.png)",
        "![[Diagram]]",
        "![[att-2]]",
        "![[report_v2.pdf]]",
        "[[note-9]]",
        "See [[note-7]] next",
      ].join("\n\n"),
    );
  });

  it("writes an image's size after a pipe, as Obsidian reads it", () => {
    expect(
      body(
        node("image", [], { attachment: "att-1", alt: "Ridge", width: 300 }),
        node("image", [], { attachment: "att-1", alt: "Ridge", width: 300, height: 200 }),
        node("image", [], { attachment: "att-1", alt: "Ridge", width: null, height: 200 }),
        node("image", [], { src: "https://example.com/a.png", alt: "A", width: 9000 }),
        node("image", [], { src: "https://example.com/a.png", width: 300.4, height: 200 }),
        node("image", [], { src: "https://example.com/a.png", alt: "A", width: -5, height: "x" }),
      ),
    ).toBe(
      [
        "![[Ridge|300]]",
        "![[Ridge|300x200]]",
        "![[Ridge]]",
        "![A|4096](https://example.com/a.png)",
        "![|300x200](https://example.com/a.png)",
        "![A](https://example.com/a.png)",
      ].join("\n\n"),
    );
  });

  it("writes the page a PDF points at, and no page for any other file", () => {
    expect(
      body(
        node("file", [], { attachment: "a", name: "survey.pdf", mime: "application/pdf", page: 3 }),
        node("file", [], { attachment: "a", name: "scan", mime: "application/pdf", page: 12 }),
        node("file", [], { attachment: "a", name: "survey.pdf", mime: "application/pdf", page: 0 }),
        node("file", [], { attachment: "a", name: "survey.pdf", mime: "application/pdf", page: null }),
        node("file", [], { attachment: "a", name: "song.mp3", mime: "audio/mpeg", page: 3 }),
      ),
    ).toBe(
      ["![[survey.pdf#page=3]]", "![[scan#page=12]]", "![[survey.pdf]]", "![[survey.pdf]]", "![[song.mp3]]"].join(
        "\n\n",
      ),
    );
  });

  it("writes every inline mark, keeping whitespace outside delimiters", () => {
    const link = { type: "link", attrs: { href: "https://example.com" } };
    expect(
      body(
        paragraph(
          text("bold ", "bold"),
          text("italic", "italic"),
          text(" "),
          text("u", "underline"),
          text(" "),
          text("gone", "strike"),
          text(" "),
          text("lit", "highlight"),
          text(" "),
          text("a`b", "code", "bold"),
          text(" "),
          text("site", link),
          text(" "),
          text("bold link", link, "bold"),
        ),
      ),
    ).toBe(
      [
        "**bold** *italic* <u>u</u> ~~gone~~ ==lit== **``a`b``**",
        "[site](https://example.com) [**bold link**](https://example.com)",
      ].join(" "),
    );
  });

  it("keeps a mark open across runs that share it", () => {
    expect(body(paragraph(text("a ", "bold"), text("b", "bold", "italic"), text(" c", "bold")))).toBe("**a *b* c**");
  });

  it("drops links that are not web addresses but keeps their text", () => {
    expect(body(paragraph(text("click", { type: "link", attrs: { href: "javascript:alert(1)" } })))).toBe("click");
  });

  it("escapes Markdown syntax in text without touching ordinary punctuation or tags", () => {
    expect(body(paragraph(text("# not a heading")))).toBe("\\# not a heading");
    expect(body(paragraph(text("1. not a list")))).toBe("1\\. not a list");
    expect(body(paragraph(text("- not a bullet")))).toBe("\\- not a bullet");
    expect(body(paragraph(text("> not a quote")))).toBe("\\> not a quote");
    expect(body(paragraph(text("a *b* [c] `d` ~~e~~ ==f== <g> _h_ snake_case")))).toBe(
      "a \\*b\\* \\[c\\] \\`d\\` \\~\\~e\\~\\~ \\=\\=f\\=\\= \\<g> \\_h\\_ snake_case",
    );
    expect(body(paragraph(text("Hello, world! It's #tagged; 5 - 3 = 2.")))).toBe(
      "Hello, world! It's #tagged; 5 - 3 = 2.",
    );
    expect(body(paragraph(text("Pay $5, not $x$")))).toBe("Pay \\$5, not \\$x\\$");
  });

  it("preserves literal trailing hashes in the page title and heading blocks", () => {
    const state = pageState((doc) => {
      doc.title = "Issue #";
      doc.blocks = [
        node("heading", [text("Iteration ###")], { level: 2 }),
        node("heading", [text("C#")], { level: 2 }),
      ];
    });
    expect(renderOne(state).markdown).toBe("# Issue \\#\n\n## Iteration \\###\n\n## C#\n");
  });

  it("resolves Page links, mentions, and page properties to titles when known", () => {
    const state = pageState((doc) => {
      doc.title = "Source";
      doc.setProperty("parent", { type: "page", value: "n-ref" });
      doc.blocks = [
        node("noteLink", [], { note: "n-ref" }),
        paragraph(
          text("See "),
          node("noteMention", [], { note: "n-ref" }),
          text(" and "),
          node("noteMention", [], { note: "n-unknown" }),
        ),
      ];
    });
    const titles = new Map([["n-ref", "Reference material"]]);
    expect(renderOne(state, undefined, titles).markdown).toBe(
      [
        "---",
        'parent: "[[Reference material]]"',
        "---",
        "",
        "# Source",
        "",
        "[[Reference material]]",
        "",
        "See [[Reference material]] and [[n-unknown]]",
        "",
      ].join("\n"),
    );
  });

  it("percent-encodes Unicode whitespace in link destinations as UTF-8", () => {
    const link = { type: "link", attrs: { href: "https://example.com/a\u2003b" } };
    expect(body(paragraph(text("doc", link)))).toBe("[doc](https://example.com/a%E2%80%83b)");
  });

  it("writes hard breaks as backslash breaks and escapes the line after", () => {
    expect(body(paragraph(text("one"), node("hardBreak"), text("# two")))).toBe("one\\\n\\# two");
    expect(body(paragraph(text("Total"), node("hardBreak"), text("=")))).toBe("Total\\\n\\=");
    expect(body(paragraph(text("Total"), node("hardBreak"), text("--")))).toBe("Total\\\n\\--");
  });

  it("keeps the words of Blocks it does not know", () => {
    expect(body(node("mystery", [paragraph(text("inside"))]), node("widget", [text("inline words")]))).toBe(
      "inside\n\ninline words",
    );
  });
});

describe("refusedEditsMarkdown", () => {
  it("renders individual pages and a combined bundle with fenced YAML properties", () => {
    const edit = (noteId: string, title: string, state: Uint8Array): RefusedNoteEdit => ({
      noteId,
      title,
      state,
      reason: "read-only",
    });
    const first = pageState((doc) => {
      doc.title = "First";
      doc.setProperty("done", { type: "checkbox", value: false });
      doc.blocks = [paragraph(text("One"))];
    });
    const second = pageState((doc) => (doc.blocks = [paragraph(text("Two"))]));
    const result = refusedEditsMarkdown("Team / Notes", [edit("n1", "Old", first), edit("n2", "Second", second)]);
    expect(result.pages.map((page) => ({ title: page.title, filename: page.filename }))).toEqual([
      { title: "First", filename: "First.md" },
      { title: "Second", filename: "Second.md" },
    ]);
    expect(result.bundle).toEqual({
      filename: "Team _ Notes unsaved pages.md",
      markdown: "# First\n\n```yaml\ndone: false\n```\n\nOne\n\n---\n\n# Second\n\nTwo\n",
    });
  });

  it("resolves links between refused Pages and known Space Pages in both single-page and bundled output", () => {
    const ref = pageState((doc) => {
      doc.title = "Reference material";
      doc.blocks = [paragraph(text("Details"))];
    });
    const source = pageState((doc) => {
      doc.title = "Draft";
      doc.blocks = [
        paragraph(
          text("See "),
          node("noteMention", [], { note: "n-ref" }),
          text(" and "),
          node("noteMention", [], { note: "n-live" }),
        ),
      ];
    });
    const edits: RefusedNoteEdit[] = [
      { noteId: "n-ref", title: "Old ref", state: ref, reason: "read-only" },
      { noteId: "n-src", title: "Draft", state: source, reason: "read-only" },
    ];
    const result = refusedEditsMarkdown("Notes", edits, new Map([["n-live", "Live page"]]));
    expect(result.pages[1]?.markdown).toContain("See [[Reference material]] and [[Live page]]");
    expect(result.bundle.markdown).toContain("See [[Reference material]] and [[Live page]]");
  });

  it("exports wikilink aliases, heading anchors, same-page anchors, and block IDs in Obsidian syntax", () => {
    const state = pageState((doc) => {
      doc.title = "Notes";
      doc.blocks = [
        paragraph(
          node("noteMention", [], { note: "n-live", alias: "Alias" }),
          text(" "),
          node("noteMention", [], { note: "n-live", heading: "Goals" }),
          text(" "),
          node("noteMention", [], { note: "n-live", heading: "Goals", alias: "G" }),
          text(" "),
          node("noteMention", [], { note: "n-live", blockId: "dec-1" }),
          text(" "),
          node("noteMention", [], { note: null, heading: "Local" }),
          text(" "),
          node("noteMention", [], { note: null, blockId: "self-1", alias: "Jump" }),
        ),
      ];
    });
    const result = refusedEditsMarkdown(
      "Space",
      [{ noteId: "n-1", title: "Notes", state, reason: "read-only" }],
      new Map([["n-live", "Live page"]]),
    );
    expect(result.pages[0]?.markdown).toContain(
      "[[Live page|Alias]] [[Live page#Goals]] [[Live page#Goals|G]] [[Live page#^dec-1]] [[#Local]] [[#^self-1|Jump]]",
    );
  });

  it("exports transclusion embeds as ![[...]] Markdown syntax", () => {
    const state = pageState((doc) => {
      doc.title = "Hub";
      doc.blocks = [
        node("noteEmbed", [], { note: "n-live" }),
        node("noteEmbed", [], { note: "n-live", heading: "Goals" }),
        node("noteEmbed", [], { note: "n-live", blockId: "dec-1" }),
        node("noteEmbed", [], { note: null, heading: "Local" }),
        node("noteEmbed", [], { note: null, blockId: "self-1" }),
      ];
    });
    const result = refusedEditsMarkdown(
      "Space",
      [{ noteId: "n-1", title: "Hub", state, reason: "read-only" }],
      new Map([["n-live", "Live page"]]),
    );
    expect(result.pages[0]?.markdown).toContain(
      "![[Live page]]\n\n![[Live page#Goals]]\n\n![[Live page#^dec-1]]\n\n![[#Local]]\n\n![[#^self-1]]",
    );
  });

  it("names the bundle without a Space name and holds nothing without Pages", () => {
    expect(refusedEditsMarkdown(" ", [])).toEqual({
      pages: [],
      bundle: { filename: "unsaved pages.md", markdown: "" },
    });
  });
});

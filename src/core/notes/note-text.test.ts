import { describe, expect, it } from "vitest";
import { appendSection, bodyOf, firstLine, headingOf, keepBoth, quoteBlock } from "./note-text";

describe("a note's text", () => {
  it("the body is what follows the title line", () => {
    expect(bodyOf("# Title\n\nwords here\n")).toBe("words here");
    expect(bodyOf("# Title\n")).toBe("");
    expect(bodyOf("no heading\nmore")).toBe("no heading\nmore");
    expect(headingOf("# Title\n\nx")).toBe("Title");
    expect(headingOf("words")).toBeNull();
  });

  it("a closed card's first line has its Markdown marks removed", () => {
    expect(firstLine("# T\n\n## Heading\nbody")).toBe("Heading");
    expect(firstLine("# T\n\n- [ ] buy milk")).toBe("buy milk");
    expect(firstLine("# T\n\n> quoted words")).toBe("quoted words");
    expect(firstLine("# T\n\n1. first step")).toBe("first step");
    expect(firstLine("# T\n\n\n\nafter blank lines")).toBe("after blank lines");
    expect(firstLine("# T\n\n```js\ncode\n```")).toBe("code");
    expect(firstLine("# T\n\nA **bold** `code` and [a link](https://x.y)")).toBe("A bold code and a link");
    expect(firstLine("# T\n")).toBe("");
    expect(Array.from(firstLine(`# T\n\n${"x".repeat(300)}`)).length).toBe(140);
  });

  it("keeps both versions as two sections, theirs first, and never doubles what is the same", () => {
    expect(keepBoth("# T\n\nmine", "# T\n\ntheirs")).toBe("# T\n\ntheirs\n\n## From this device\n\nmine\n");
    expect(keepBoth("# T\n\nsame", "# T\n\nsame\n")).toBe("# T\n\nsame\n");
    expect(keepBoth("# T\n", "# T\n\ntheirs")).toBe("# T\n\ntheirs");
    expect(keepBoth("# T\n\nmine", "")).toBe("# T\n\nmine");
  });

  it("adds another text as a section", () => {
    expect(appendSection("# T\n\nmine\n", "From a sync copy", "# T\n\ncopy")).toBe(
      "# T\n\nmine\n\n## From a sync copy\n\ncopy\n",
    );
    expect(appendSection("# T\n\nmine", "X", "# T\n")).toBe("# T\n\nmine");
  });

  it("a lesson's passage becomes a quote with where it came from, every line quoted", () => {
    expect(quoteBlock("  A quorum overlaps.  ", "Lesson · card 2")).toBe(
      "> A quorum overlaps.\n>\n> — Lesson · card 2",
    );
    expect(quoteBlock("One\n\nTwo", "Lesson")).toBe("> One\n>\n> Two\n>\n> — Lesson");
  });
});

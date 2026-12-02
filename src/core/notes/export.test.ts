import { describe, expect, it } from "vitest";
import { EVERYTHING_FOLDER, exportEverything, exportNote, exportNotes, exportNotice, withKept } from "./export";
import { isExportName, safeName } from "./export-names";
import type { NoteCard } from "./notes";

const card = (key: string, kind: NoteCard["kind"], title: string, text: string, area: string | null = null) => ({
  key,
  kind,
  title,
  area,
  text,
});
const kept = (quote: string, from = "Lesson · card 2", note: string | null = null) => ({
  id: `h_${quote.length}` as never,
  quote,
  note,
  from,
});

describe("export names", () => {
  it("a title is made safe", () => {
    expect(safeName("A/B testing: what?")).toBe("A-B testing- what-");
    expect(safeName("  ..hidden.. ")).toBe("hidden");
    expect(safeName("")).toBe("Untitled");
    expect(safeName("///")).toBe("---");
    expect(safeName("con")).toBe("con_");
    expect(safeName("LPT3")).toBe("LPT3_");
    expect(safeName("link [[x]] #tag ^ref")).toBe("link --x-- -tag -ref");
    // At most 185 bytes of name (UTF-8), whole characters: 80 emoji are 320 bytes.
    expect(new TextEncoder().encode(safeName("😀".repeat(80))).length).toBeLessThanOrEqual(185);
    expect(safeName("é".repeat(200))).toBe("é".repeat(92));
    expect(safeName("cafe\u0301")).toBe("caf\u00e9");
    expect(safeName("CON")).toBe("CON_");
    expect(safeName("Con. law")).toBe("Con_. law");
    expect(safeName("Aux. verbs")).toBe("Aux_. verbs");
    expect(safeName("con.txt")).toBe("con_.txt");
    expect(safeName("con .md")).toBe("con_ .md");
    expect(safeName("COM\u00b9")).toBe("COM\u00b9_");
    expect(safeName("CONIN$")).toBe("CONIN$_");
    expect(safeName("tab\tand\nnewline")).toBe("tab-and-newline");
  });

  it("names are unique whatever the case, and keep space.md and index.md for themselves", () => {
    const out = exportNotes("Stoicism", [
      card("space", "space", "Space notebook", "# Stoicism\n\nlinks"),
      card("i1", "idea", "Index", "# Index\n\na"),
      card("i2", "idea", "index", "# index\n\nb"),
      card("i3", "idea", "Space", "# Space\n\nc"),
      card("i4", "idea", "Dichotomy", "# Dichotomy\n\nd"),
      card("i5", "idea", "dichotomy", "# dichotomy\n\ne"),
    ]);
    expect(out.files.map((f) => f.name)).toEqual([
      "space.md",
      "Index 2.md",
      "index 3.md",
      "Space 2.md",
      "Dichotomy.md",
      "dichotomy 2.md",
      "index.md",
    ]);
    expect(new Set(out.files.map((f) => f.name.toLowerCase())).size).toBe(out.files.length);
  });

  it("two titles that are one name once normalised, or differ in case, get different names", () => {
    const out = exportNotes("S", [
      card("a", "idea", "caf\u00e9", "# x"),
      card("b", "idea", "cafe\u0301", "# y"),
      card("c", "idea", "CAFÉ", "# z"),
    ]);
    expect(out.files.map((f) => f.name).slice(1, 4)).toEqual(["café.md", "café 2.md", "CAFÉ 3.md"]);
  });
  it("holds each note's text as it is, and an index that links them", () => {
    const out = exportNotes("A/B tests", [
      card("space", "space", "Space notebook", "# A/B tests\n\nplans"),
      card("i1", "idea", "Sample [size]", "# Sample [size]\n\nn = $\\frac{1}{2}$", "Power"),
      card("r", "removed", "Notes from Gone", "# Gone\n\nold"),
    ]);
    expect(out.folder).toBe("A-B tests");
    expect(out.files.find((f) => f.name === "space.md")!.text).toBe("# A/B tests\n\nplans");
    expect(out.files.find((f) => f.name === "Sample -size-.md")!.text).toBe("# Sample [size]\n\nn = $\\frac{1}{2}$");
    expect(out.files.find((f) => f.name === "index.md")!.text).toBe(
      "# A/B tests\n\n- [Space notebook](space.md)\n\n## Ideas\n\n- [Sample " +
        "\\[size\\]](Sample%20-size-.md) (Power)\n\n## Notes from removed ideas\n\n- [Notes from " +
        "Gone](Notes%20from%20Gone.md)\n",
    );
  });

  it("a Space with no ideas still exports its notebook and an index", () => {
    const out = exportNotes("Empty", [card("space", "space", "Space notebook", "# Empty\n\n")]);
    expect(out.files.map((f) => f.name)).toEqual(["space.md", "index.md"]);
  });
});

describe("highlights, one note and everything", () => {
  it("an idea's highlights go at the end of its file, quoted with their card; a note without any is as it is", () => {
    expect(
      withKept("# Q\n\nwords\n\n", [kept("A quorum overlaps."), kept("Sloppy.", "Lesson", "why it matters")]),
    ).toBe(
      "# Q\n\nwords\n\n## Highlights from the lesson\n\n> A quorum overlaps.\n>\n> — Lesson · card " +
        "2\n\n> Sloppy.\n>\n> — Lesson\n\nwhy it matters\n",
    );
    expect(withKept("# Q\n\nwords\n", [])).toBe("# Q\n\nwords\n");
    const out = exportNotes(
      "S",
      [card("space", "space", "Space notebook", "# S\n\n"), card("i1", "idea", "Q", "# Q\n\nw")],
      new Map([
        ["i1", [kept("x")]],
        ["space", [kept("y")]],
      ]),
    );
    expect(out.files.find((f) => f.name === "Q.md")!.text).toContain("> x");
    expect(out.files.find((f) => f.name === "space.md")!.text).toBe("# S\n\n");
  });

  it("one note is a folder named for it with its one file; the notebook is named for its Space", () => {
    expect(exportNote("Stoicism", card("i1", "idea", "Dichotomy", "# Dichotomy\n\nd"), [kept("up to us")])).toEqual({
      folder: "Dichotomy",
      files: [{ name: "Dichotomy.md", text: expect.stringContaining("> up to us") }],
    });
    expect(exportNote("Stoicism", card("space", "space", "Space notebook", "# Stoicism\n\nplans"))).toEqual({
      folder: "Stoicism notebook",
      files: [{ name: "Stoicism notebook.md", text: "# Stoicism\n\nplans" }],
    });
  });

  it("everything is a folder per Space, unique whatever the case, under one, with an index of the Spaces", () => {
    const out = exportEverything([
      {
        title: "A/B",
        cards: [card("space", "space", "Space notebook", "# A/B\n\n"), card("i1", "idea", "Power", "# Power\n\np")],
      },
      { title: "a-b", cards: [card("space", "space", "Space notebook", "# a-b\n\nplans")] },
    ]);
    expect(out.folder).toBe(EVERYTHING_FOLDER);
    expect(out.files.map((f) => f.name)).toEqual([
      "A-B/space.md",
      "A-B/Power.md",
      "A-B/index.md",
      "a-b 2/space.md",
      "a-b 2/index.md",
      "index.md",
    ]);
    expect(out.files.at(-1)!.text).toBe("# Notes\n\n- [A/B](A-B/index.md)\n- [a-b](a-b%202/index.md)\n");
  });
  it("a Space titled like the index is no folder of that name: the index and the folder are both there", () => {
    const out = exportEverything([
      { title: "INDEX.md", cards: [card("space", "space", "Space notebook", "# INDEX.md\n\nplans")] },
    ]);
    expect(out.files.map((f) => f.name)).toEqual(["INDEX.md 2/space.md", "INDEX.md 2/index.md", "index.md"]);
  });
});

describe("the name rule is one: whatever safeName makes, the bridge's check accepts", () => {
  it("every reserved name, with and without more after the dot", () => {
    const reserved = [
      "CON",
      "PRN",
      "AUX",
      "NUL",
      "CONIN$",
      "CONOUT$",
      ...Array.from({ length: 10 }, (_, n) => `COM${n}`),
      ...Array.from({ length: 10 }, (_, n) => `LPT${n}`),
      "COM\u00b9",
      "COM\u00b2",
      "COM\u00b3",
      "LPT\u00b9",
      "LPT\u00b2",
      "LPT\u00b3",
    ];
    for (const r of reserved)
      for (const title of [r, r.toLowerCase(), `${r}. law`, `${r}.txt`, `${r} .md`, `${r}.`]) {
        const name = `${safeName(title)}.md`;
        expect(isExportName(name), `${title} -> ${name}`).toBe(true);
      }
    for (const bad of ["CON.md", "con .md", "Con. law.md", "COM\u00b9.md", "conin$.md", "LPT0.md"])
      expect(isExportName(bad), bad).toBe(false);
  });
});

describe("the notice when an export fails", () => {
  it("is in plain words, without the platform's wrapping", () => {
    expect(exportNotice(new Error("Error invoking remote method 'shell:exportNotes': Error: EACCES: Stoicism"))).toBe(
      "Couldn't export: no permission to write in Stoicism",
    );
    expect(exportNotice(new Error("ENOSPC: Stoicism/space.md"))).toBe(
      "Couldn't export: the disk is full, writing Stoicism/space.md",
    );
    expect(exportNotice(new Error("EIO: Stoicism"))).toBe("Couldn't export: Stoicism could not be written");
    expect(exportNotice(new Error("something odd"))).toBe("Couldn't export the notes.");
  });
});

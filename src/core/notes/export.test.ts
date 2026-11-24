import { describe, expect, it } from "vitest";
import { exportNotes, exportNotice, safeName } from "./export";
import type { NoteCard } from "./notes";
import type { Note } from "./notes";

const note = (text: string) => ({ text, version: "absent", inherited: false, conflicts: [] }) as unknown as Note;
const card = (key: string, kind: NoteCard["kind"], title: string, text: string, area: string | null = null): NoteCard => ({ key, ref: kind === "space" ? "space" : ({ idea: key } as never), kind, title, area, ready: false, note: note(text) });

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
    expect(out.files.map((f) => f.name)).toEqual(["space.md", "Index 2.md", "index 3.md", "Space 2.md", "Dichotomy.md", "dichotomy 2.md", "index.md"]);
    expect(new Set(out.files.map((f) => f.name.toLowerCase())).size).toBe(out.files.length);
  });

  it("two titles that are one name once normalised, or differ in case, get different names", () => {
    const out = exportNotes("S", [card("a", "idea", "caf\u00e9", "# x"), card("b", "idea", "cafe\u0301", "# y"), card("c", "idea", "CAFÉ", "# z")]);
    expect(out.files.map((f) => f.name).slice(1, 4)).toEqual(["café.md", "café 2.md", "CAFÉ 3.md"]);
  });
  it("holds each note's text as it is, and an index that links them", () => {
    const out = exportNotes("A/B tests", [card("space", "space", "Space notebook", "# A/B tests\n\nplans"), card("i1", "idea", "Sample [size]", "# Sample [size]\n\nn = $\\frac{1}{2}$", "Power"), card("r", "removed", "Notes from Gone", "# Gone\n\nold")]);
    expect(out.folder).toBe("A-B tests");
    expect(out.files.find((f) => f.name === "space.md")!.text).toBe("# A/B tests\n\nplans");
    expect(out.files.find((f) => f.name === "Sample -size-.md")!.text).toBe("# Sample [size]\n\nn = $\\frac{1}{2}$");
    expect(out.files.find((f) => f.name === "index.md")!.text).toBe(
      "# A/B tests\n\n- [Space notebook](space.md)\n\n## Ideas\n\n- [Sample \\[size\\]](Sample%20-size-.md) (Power)\n\n## Notes from removed ideas\n\n- [Notes from Gone](Notes%20from%20Gone.md)\n",
    );
  });

  it("a Space with no ideas still exports its notebook and an index", () => {
    const out = exportNotes("Empty", [card("space", "space", "Space notebook", "# Empty\n\n")]);
    expect(out.files.map((f) => f.name)).toEqual(["space.md", "index.md"]);
  });
});

describe("the name rule is one: whatever safeName makes, the bridge's check accepts", () => {
  it("every reserved name, with and without more after the dot", async () => {
    const { isExportName } = await import("../../desktop/bridge");
    const reserved = ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$", ...Array.from({ length: 10 }, (_, n) => `COM${n}`), ...Array.from({ length: 10 }, (_, n) => `LPT${n}`), "COM\u00b9", "COM\u00b2", "COM\u00b3", "LPT\u00b9", "LPT\u00b2", "LPT\u00b3"];
    for (const r of reserved) for (const title of [r, r.toLowerCase(), `${r}. law`, `${r}.txt`, `${r} .md`, `${r}.`]) {
      const name = `${safeName(title)}.md`;
      expect(isExportName(name, 200), `${title} -> ${name}`).toBe(true);
    }
    for (const bad of ["CON.md", "con .md", "Con. law.md", "COM\u00b9.md", "conin$.md", "LPT0.md"]) expect(isExportName(bad, 200), bad).toBe(false);
  });
});

describe("the notice when an export fails", () => {
  it("is in plain words, without the platform's wrapping", () => {
    expect(exportNotice(new Error("Error invoking remote method 'shell:exportNotes': Error: EACCES: Stoicism"))).toBe("Couldn't export: no permission to write in Stoicism");
    expect(exportNotice(new Error("ENOSPC: Stoicism/space.md"))).toBe("Couldn't export: the disk is full, writing Stoicism/space.md");
    expect(exportNotice(new Error("EIO: Stoicism"))).toBe("Couldn't export: Stoicism could not be written");
    expect(exportNotice(new Error("something odd"))).toBe("Couldn't export the notes.");
  });
});

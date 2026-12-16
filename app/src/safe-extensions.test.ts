import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  isSafeOpenExtension,
  safeInlineMime,
  safeMarkdownFilename,
  sanitizeAttachmentFilename,
} from "./safe-extensions";

describe("isSafeOpenExtension", () => {
  it.each([
    "photo.png",
    "Photo.JPG",
    "scan.jpeg",
    "report.pdf",
    "notes.txt",
    "README.md",
    "table.csv",
    "table.tsv",
    "data.json",
    "letter.rtf",
    "budget.xlsx",
    "slides.pptx",
    "essay.docx",
    "essay.odt",
    "song.mp3",
    "clip.mp4",
    "clip.MOV",
    "archive.exe.pdf",
    "report.pdf.",
  ])("opens %s", (name) => {
    expect(isSafeOpenExtension(name)).toBe(true);
  });

  it.each([
    "setup.exe",
    "report.pdf.exe",
    "invoice.pdf.scr",
    "run.bat",
    "run.cmd",
    "script.ps1",
    "script.sh",
    "script.js",
    "macro.vbs",
    "installer.msi",
    "disk.dmg",
    "Tool.app",
    "shortcut.lnk",
    "launcher.desktop",
    "link.url",
    "package.jar",
    "page.html",
    "page.htm",
    "page.xhtml",
    "drawing.svg",
    "macro.docm",
    "unknown.xyz",
    "no-extension",
    ".pdf",
    "...pdf",
    "report.pdf.exe:stream",
    "invoice\u202Efdp.exe",
    "report.pdf\u0000.exe",
  ])("refuses %s", (name) => {
    expect(isSafeOpenExtension(name)).toBe(false);
  });
});

describe("sanitizeAttachmentFilename", () => {
  it.each([
    ["photo.png", "photo.png"],
    ["../../etc/passwd", "_.._etc_passwd"],
    ["C:\\Windows\\evil.pdf", "C__Windows_evil.pdf"],
    ['a<b>c:d"e|f?g*h.txt', "a_b_c_d_e_f_g_h.txt"],
    ["invoice\u202Efdp.exe", "invoicefdp.exe"],
    ["line\nbreak\t.txt", "linebreak.txt"],
    ["  spaced   out .pdf  ", "spaced out .pdf"],
    ["trailing dots...", "trailing dots"],
    [".hidden", "hidden"],
    ["CON", "_CON"],
    ["nul.txt", "_nul.txt"],
    ["lpt1", "_lpt1"],
    ["CONIN$", "_CONIN$"],
    ["conout$.txt", "_conout$.txt"],
    ["COM¹", "_COM¹"],
    ["lpt³.pdf", "_lpt³.pdf"],
    ["CON .txt", "_CON .txt"],
    ["console.txt", "console.txt"],
    ["", "attachment"],
    ["...", "attachment"],
    ["\u0000\u0001", "attachment"],
    ["re\u0301sume\u0301.pdf", "résumé.pdf"],
  ])("turns %j into %j", (input, expected) => {
    expect(sanitizeAttachmentFilename(input)).toBe(expected);
  });

  const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length;

  it("shortens long names to 200 UTF-8 bytes but keeps the extension and whole code points", () => {
    const name = sanitizeAttachmentFilename(`${"🎉".repeat(200)}.pdf`);
    expect(utf8Bytes(name)).toBe(200);
    expect(name).toBe(`${"🎉".repeat(49)}.pdf`);
    expect(name.isWellFormed()).toBe(true);
  });

  it("keeps a long Unicode name under the 255-byte file system limit", () => {
    const name = sanitizeAttachmentFilename(`${"日本語のファイル名".repeat(20)}.docx`);
    expect(utf8Bytes(name)).toBeLessThanOrEqual(200);
    expect(name.endsWith(".docx")).toBe(true);
    expect(isSafeOpenExtension(name)).toBe(true);
  });

  it("trims a trailing dot or space that cutting a long extension leaves behind", () => {
    const name = sanitizeAttachmentFilename(`${"a".repeat(199)}. ${"b".repeat(60)}`);
    expect(name).toBe("a".repeat(199));
    expect(sanitizeAttachmentFilename(name)).toBe(name);
  });

  it("is idempotent, bounded, and agrees with isSafeOpenExtension for any name", () => {
    const piece = fc.oneof(
      fc.string({ unit: "binary", maxLength: 80 }),
      fc.constantFrom(".", " ", ". ", "..", "CON", "conin$", "COM¹", "lpt3", ".pdf", ".exe", "🎉", "e\u0301"),
    );
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 12 }), (pieces) => {
        const raw = pieces.join("");
        const once = sanitizeAttachmentFilename(raw);
        expect(sanitizeAttachmentFilename(once)).toBe(once);
        expect(utf8Bytes(once)).toBeLessThanOrEqual(200);
        expect(once).not.toMatch(/[\s.]$/);
        expect(once.isWellFormed()).toBe(true);
        expect(isSafeOpenExtension(once)).toBe(isSafeOpenExtension(raw));
      }),
      { numRuns: 2_000 },
    );
  });
});

describe("safeInlineMime", () => {
  it.each([
    ["image/png", "image/png"],
    ["IMAGE/JPEG", "image/jpeg"],
    ["application/pdf", "application/pdf"],
    ["text/plain; charset=utf-8", "text/plain"],
    ["audio/mpeg", "audio/mpeg"],
    ["video/mp4", "video/mp4"],
  ])("keeps passive %s", (input, expected) => {
    expect(safeInlineMime(input)).toBe(expected);
  });

  it.each([
    "text/html",
    "TEXT/HTML; charset=utf-8",
    "image/svg+xml",
    "application/xhtml+xml",
    "text/javascript",
    "application/javascript",
    "text/xml",
    "application/xml",
    "multipart/x-mixed-replace",
    "application/x-msdownload",
    "",
    "not a mime",
  ])("downgrades %j to a download", (input) => {
    expect(safeInlineMime(input)).toBe("application/octet-stream");
  });
});

describe("safeMarkdownFilename", () => {
  it.each([
    ["Plan", "Plan.md"],
    ["", "Untitled.md"],
    ["   ", "Untitled.md"],
    ["...", "Untitled.md"],
    [".md", "Untitled.md"],
    ["a/b\\c", "a_b_c.md"],
    ["Notes.md", "Notes.md"],
    ["Notes.MD.md", "Notes.md"],
    ["Ends with dot.", "Ends with dot.md"],
    ["CON", "_CON.md"],
  ])("names %j as %j", (title, expected) => {
    expect(safeMarkdownFilename(title)).toBe(expected);
  });

  it("keeps the .md extension when cutting a long title", () => {
    const name = safeMarkdownFilename("x".repeat(400));
    expect(name.endsWith(".md")).toBe(true);
    expect(name.length).toBeLessThanOrEqual(200);
  });
});

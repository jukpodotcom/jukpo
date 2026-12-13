import { describe, expect, it } from "vitest";
import { isSafeOpenExtension, safeInlineMime, sanitizeAttachmentFilename } from "./safe-extensions";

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
    ["", "attachment"],
    ["...", "attachment"],
    ["\u0000\u0001", "attachment"],
    ["re\u0301sume\u0301.pdf", "résumé.pdf"],
  ])("turns %j into %j", (input, expected) => {
    expect(sanitizeAttachmentFilename(input)).toBe(expected);
  });

  it("shortens long names but keeps the extension and whole code points", () => {
    const name = sanitizeAttachmentFilename(`${"🎉".repeat(200)}.pdf`);
    expect([...name]).toHaveLength(120);
    expect(name.endsWith("🎉.pdf")).toBe(true);
    expect(name.isWellFormed()).toBe(true);
  });

  it("is idempotent", () => {
    for (const input of ["../a.pdf", " CON.txt ", "x".repeat(300), "a\u202Eb.exe"]) {
      const once = sanitizeAttachmentFilename(input);
      expect(sanitizeAttachmentFilename(once)).toBe(once);
    }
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

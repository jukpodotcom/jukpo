/** The notes panel beside a Space's pages: writing, saving, the cards, reopening, maths, the keyboard. */
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { launch } from "./launch";
import { seed } from "./seed";
import { shot, space } from "./ui";

/** A Space with two ideas, the first already having a note (made by another device, say). */
async function seeded(home: string) {
  let id = "";
  await seed(home, async (s) => {
    id = await s.space("Stoicism", { Control: ["Dichotomy", "Premeditation"] }, Date.parse("2026-10-01T10:00:00Z"));
    const handle = s.record.space(id as never);
    const dichotomy = (await handle.state()).areas[0]!.ideas[0]!;
    const note = await handle.startNote({ idea: dichotomy.id });
    await handle.writeNote({ idea: dichotomy.id }, "# Dichotomy\n\nSome things are up to us: the mitochondria of Stoic ethics.", note);
  });
  return id;
}

const panel = (win: Page) => win.getByTestId("notes-panel");
const openStoicism = async (win: Page) => {
  await space(win, "Stoicism").getByRole("button").first().click();
  await expect(win.getByTestId("space-title")).toHaveText("Stoicism");
  await expect(panel(win)).toBeVisible();
};
const editor = (win: Page, card: string) => win.locator(`[data-note="${card}"] .cm-content`);

test("write in the Space notebook, switch to an idea's card, and find both after the app is closed and opened again", async () => {
  let id = "";
  const launched = await launch({ before: async (home) => void (id = await seeded(home)) });
  try {
    let win = await launched.app.firstWindow();
    await openStoicism(win);
    // The Space page opens the Space notebook's card, and an idea with a note has a closed card, title and first line.
    const book = panel(win).locator("[data-note='space']");
    await expect(book).toHaveAttribute("data-open", "true");
    const idea = panel(win).locator("section", { has: win.getByRole("heading", { name: "Dichotomy" }) });
    await expect(idea).toHaveAttribute("data-open", "false");
    await expect(idea).toContainText("Some things are up to us");

    await editor(win, "space").click();
    await win.keyboard.press("Control+End");
    await win.keyboard.type("Read Epictetus this week.");
    await expect(book.getByTestId("note-status")).toHaveText("Saved");

    await idea.getByRole("button", { name: /Dichotomy/ }).click();
    await expect(idea).toHaveAttribute("data-open", "true");
    const dichotomy = idea.getAttribute("data-note");
    await idea.locator(".cm-content").click();
    await win.keyboard.press("Control+End");
    await win.keyboard.type(" What is up to us is my judgement.");
    await expect(idea.getByTestId("note-status")).toHaveText("Saved");
    // A closed card shows its first line.
    await idea.getByRole("button", { name: /Dichotomy/ }).click();
    await expect(idea).toContainText("Some things are up to us");

    // On disk: plain Markdown, the title line first.
    const notes = join(launched.home, "record", "spaces", id, "notes");
    await expect.poll(() => readFile(join(notes, "space.md"), "utf8")).toBe("# Stoicism\n\nRead Epictetus this week.");
    expect(await dichotomy).toBeTruthy();

    // Closed and opened again.
    win = await (await launched.reopen()).firstWindow();
    await openStoicism(win);
    await expect(editor(win, "space")).toContainText("Read Epictetus this week.");
    await expect(panel(win).locator("section", { has: win.getByRole("heading", { name: "Dichotomy" }) })).toContainText("What is up to us is my judgement.");
  } finally {
    await launched.close();
  }
});

test("the panel's open or closed state is remembered, and the title bar button and Ctrl+Shift+N toggle it", async () => {
  const launched = await launch({ before: async (home) => void (await seeded(home)) });
  try {
    let win = await launched.app.firstWindow();
    await openStoicism(win);
    await win.getByRole("button", { name: "Notes", exact: true }).click();
    await expect(panel(win)).toHaveCount(0);
    win = await (await launched.reopen()).firstWindow();
    await space(win, "Stoicism").getByRole("button").first().click();
    await expect(win.getByTestId("space-title")).toHaveText("Stoicism");
    await expect(panel(win)).toHaveCount(0);
    // The keyboard opens it and puts the cursor in the notebook; again, and it closes.
    await win.keyboard.press("Control+Shift+N");
    await expect(panel(win)).toBeVisible();
    await expect(editor(win, "space")).toBeFocused();
    await win.keyboard.type("typed at once");
    await win.keyboard.press("Control+Shift+N");
    await expect(panel(win)).toHaveCount(0);
    await win.keyboard.press("Control+Shift+N");
    await expect(editor(win, "space")).toContainText("typed at once");
  } finally {
    await launched.close();
  }
});

test("maths is drawn in place, and its source shows on the line the cursor is on; marks hide off the active line", async () => {
  const launched = await launch({ before: async (home) => void (await seeded(home)) });
  try {
    const win = await launched.app.firstWindow();
    await openStoicism(win);
    await editor(win, "space").click();
    await win.keyboard.press("Control+End");
    await win.keyboard.type("Area is $\\pi r^2$ and **bold**\n\n$$\n\\int_0^1 x\\,dx\n$$\n\nlast line");
    const content = editor(win, "space");
    await expect(content.locator(".katex")).toHaveCount(2);
    // The source of the line with the cursor is not shown rendered; the others are.
    await expect(content.locator(".cm-lp-math-src")).toHaveCount(0);
    await expect(content.locator(".cm-lp-strong")).toContainText("bold");
    await expect(content).not.toContainText("**bold**");
    // Up from the last line, past the blank one, the cursor enters the drawn block and its source opens.
    await win.keyboard.press("ArrowUp");
    await win.keyboard.press("ArrowUp");
    await expect(content.locator(".cm-lp-math-src")).toHaveCount(3);
    await expect(content.locator(".katex")).toHaveCount(1);
    // A press on the drawn formula opens its source too.
    const formula = (await content.locator(".katex").boundingBox())!;
    await win.mouse.click(formula.x + formula.width / 2, formula.y + formula.height / 2);
    await expect(content.locator(".cm-lp-math-src")).toHaveCount(1);
    // The cursor blinks for ever, and a picture waits for animations to end: leave the editor first.
    await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await shot(win, "notes-math");
  } finally {
    await launched.close();
  }
});

const seedDir = (home: string, id: string) => join(home, "record", "spaces", id, "notes");

test("a note changed on another device is never overwritten: the learner's text is kept and they choose", async () => {
  let id = "";
  const launched = await launch({ before: async (home) => void (id = await seeded(home)) });
  try {
    const win = await launched.app.firstWindow();
    await openStoicism(win);
    const book = panel(win).locator("[data-note='space']");
    await editor(win, "space").click();
    await win.keyboard.press("Control+End");
    await win.keyboard.type("first words");
    await expect(book.getByTestId("note-status")).toHaveText("Saved");
    const file = join(seedDir(launched.home, id), "space.md");
    // Another device's copy arrives (a sync tool put it there).
    await writeFile(file, "# Stoicism\n\nwritten on the phone\n");
    await win.keyboard.type(" and more");
    const choice = book.getByTestId("changed-elsewhere");
    await expect(choice).toBeVisible();
    await expect(choice.getByTestId("elsewhere-text")).toHaveText("# Stoicism\n\nwritten on the phone\n");
    // Nothing was overwritten, and the learner's text is still on screen.
    expect(await readFile(file, "utf8")).toBe("# Stoicism\n\nwritten on the phone\n");
    await expect(editor(win, "space")).toContainText("first words and more");
    await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await shot(win, "notes-changed-elsewhere");
    await choice.getByRole("button", { name: "Keep both" }).click();
    await expect(choice).toHaveCount(0);
    await expect.poll(() => readFile(file, "utf8")).toBe("# Stoicism\n\nwritten on the phone\n\n## From this device\n\nfirst words and more\n");
    await expect(book.getByTestId("note-status")).toHaveText("Saved");
    // And taking theirs, another time: their text replaces the learner's draft, which is not written.
    await editor(win, "space").click();
    await win.keyboard.press("Control+End");
    await win.keyboard.type(" extra");
    await writeFile(file, "# Stoicism\n\nsecond phone edit\n");
    await expect(book.getByTestId("changed-elsewhere")).toBeVisible();
    await book.getByRole("button", { name: "Take theirs" }).click();
    await expect(editor(win, "space")).toContainText("second phone edit");
    await expect(editor(win, "space")).not.toContainText("extra");
    expect(await readFile(file, "utf8")).toBe("# Stoicism\n\nsecond phone edit\n");
  } finally {
    await launched.close();
  }
});

test("a copy a sync tool left is shown in the note's card and can be dismissed, and stays dismissed", async () => {
  let id = "";
  const launched = await launch({ before: async (home) => void (id = await seeded(home)) });
  try {
    let win = await launched.app.firstWindow();
    await openStoicism(win);
    const dir = seedDir(launched.home, id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "space.sync-conflict-20261122-120000-ABCDEFG.md"), "# Stoicism\n\nthe other copy\n");
    // The window reads again when it gains the focus.
    await win.evaluate(() => window.dispatchEvent(new Event("focus")));
    const copy = panel(win).getByTestId("sync-copy");
    await expect(copy).toContainText("the other copy");
    await copy.getByRole("button", { name: "Dismiss" }).click();
    await expect(copy).toHaveCount(0);
    win = await (await launched.reopen()).firstWindow();
    await openStoicism(win);
    await expect(editor(win, "space")).toBeVisible();
    await expect(panel(win).getByTestId("sync-copy")).toHaveCount(0);
    // The file is still in the record: only this device stopped showing it.
    expect((await readdir(dir)).some((n) => n.includes("sync-conflict"))).toBe(true);
  } finally {
    await launched.close();
  }
});

test("Add a note from an idea in the areas list makes its card, opened, ready to type in", async () => {
  let id = "";
  const launched = await launch({ before: async (home) => void (id = await seeded(home)) });
  try {
    const win = await launched.app.firstWindow();
    await openStoicism(win);
    await win.getByRole("button", { name: "Add a note to Premeditation" }).click();
    const card = panel(win).locator("section", { has: win.getByRole("heading", { name: "Premeditation" }) });
    await expect(card).toHaveAttribute("data-open", "true");
    await expect(card.locator(".cm-content")).toBeFocused();
    await win.keyboard.press("Control+End");
    await win.keyboard.type("Imagine it going wrong.");
    await expect(card.getByTestId("note-status")).toHaveText("Saved");
    await expect(win.getByRole("button", { name: "Open the note of Premeditation" })).toBeVisible();
    const files = await readdir(join(seedDir(launched.home, id), "ideas"));
    expect(files).toHaveLength(2);
  } finally {
    await launched.close();
  }
});

test("export writes the Space as a folder of Markdown files into the folder the learner picks", async () => {
  const launched = await launch({ before: async (home) => void (await seeded(home)) });
  const target = await mkdtemp(join(tmpdir(), "jukpo-e2e-export-"));
  try {
    const win = await launched.app.firstWindow();
    await openStoicism(win);
    await launched.app.evaluate(({ dialog }, p) => {
      (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, target);
    await editor(win, "space").click();
    await win.keyboard.press("Control+End");
    await win.keyboard.type("Unsaved when export is pressed");
    await panel(win).getByRole("button", { name: "Export the notes" }).click();
    await expect(panel(win).getByTestId("exported")).toContainText("Stoicism");
    const folder = join(target, "Stoicism");
    expect((await readdir(folder)).sort()).toEqual(["Dichotomy.md", "index.md", "space.md"]);
    expect(await readFile(join(folder, "space.md"), "utf8")).toBe("# Stoicism\n\nUnsaved when export is pressed");
    expect(await readFile(join(folder, "index.md"), "utf8")).toContain("[Dichotomy](Dichotomy.md) (Control)");
  } finally {
    await launched.close();
  }
});

test("notes are in the search: the Notes group, the path, and the match in the note's text", async () => {
  const launched = await launch({ before: async (home) => void (await seeded(home)) });
  try {
    const win = await launched.app.firstWindow();
    await win.getByRole("button", { name: "Search", exact: true }).first().click();
    await win.getByRole("textbox", { name: "Search Spaces, areas and ideas" }).fill("mitochondria");
    const hit = win.getByRole("group", { name: "Notes" }).getByRole("option");
    await expect(hit).toHaveCount(1);
    await expect(hit).toContainText("Stoicism › Dichotomy");
    await expect(hit.getByTestId("note-snippet")).toContainText("mitochondria of Stoic ethics");
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("space-title")).toHaveText("Stoicism");
    await expect(panel(win).locator("section", { has: win.getByRole("heading", { name: "Dichotomy" }) })).toHaveAttribute("data-open", "true");
  } finally {
    await launched.close();
  }
});

test("the keyboard path: Tab reaches the panel's controls and its editor, undo and redo work, and Ctrl+F finds in the note", async () => {
  const launched = await launch({ before: async (home) => void (await seeded(home)) });
  try {
    const win = await launched.app.firstWindow();
    await openStoicism(win);
    await editor(win, "space").click();
    await win.keyboard.press("Control+End");
    await win.keyboard.type("alpha beta gamma");
    await win.keyboard.press("Control+z");
    await expect(editor(win, "space")).not.toContainText("alpha beta gamma");
    await win.keyboard.press("Control+Shift+z");
    await expect(editor(win, "space")).toContainText("alpha beta gamma");
    // Bold from the keyboard: the marks go when the cursor leaves the line.
    await win.keyboard.press("Home");
    await win.keyboard.press("Control+Shift+ArrowRight");
    await win.keyboard.press("Control+b");
    await win.keyboard.press("Control+Home");
    await expect(editor(win, "space").locator(".cm-lp-strong")).toHaveText("alpha");
    // Find in note.
    await win.keyboard.press("Control+f");
    const find = win.getByRole("textbox", { name: "Find in note" });
    await expect(find).toBeFocused();
    await find.fill("gamma");
    await win.keyboard.press("Enter");
    await expect(editor(win, "space").locator(".cm-searchMatch").first()).toBeVisible();
    await win.keyboard.press("Escape");
    // Tab leaves the editor (it is no trap) and reaches the next card's header.
    await editor(win, "space").click();
    await win.keyboard.press("Tab");
    await expect(win.getByRole("button", { name: /Dichotomy/ }).last()).toBeFocused();
    await win.keyboard.press("Enter");
    await expect(panel(win).locator("[data-note]").nth(1)).toHaveAttribute("data-open", "true");
  } finally {
    await launched.close();
  }
});

test("words are never lost: typing then closing the app at once, or reloading, or leaving a conflict unanswered, finds them again", async () => {
  let id = "";
  const launched = await launch({ before: async (home) => void (id = await seeded(home)) });
  try {
    let win = await launched.app.firstWindow();
    await openStoicism(win);
    await editor(win, "space").click();
    await win.keyboard.press("Control+End");
    // Typed and the window closed before the pause that saves.
    await win.keyboard.type("last words");
    win = await (await launched.reopen()).firstWindow();
    await openStoicism(win);
    await expect(editor(win, "space")).toContainText("last words");

    // Typed and the page reloaded.
    await editor(win, "space").click();
    await win.keyboard.press("Control+End");
    await win.keyboard.type(" and after a reload");
    await win.reload();
    await openStoicism(win);
    await expect(editor(win, "space")).toContainText("last words and after a reload");

    // A conflict nobody answered: the learner's text is kept in the device folder and the same choice is there next time.
    const file = join(seedDir(launched.home, id), "space.md");
    await expect.poll(() => readFile(file, "utf8")).toContain("after a reload");
    await editor(win, "space").click();
    await win.keyboard.press("Control+End");
    await win.keyboard.type(" unanswered");
    await writeFile(file, "# Stoicism\n\nfrom the phone\n");
    await expect(panel(win).getByTestId("changed-elsewhere")).toBeVisible();
    win = await (await launched.reopen()).firstWindow();
    await openStoicism(win);
    const choice = panel(win).getByTestId("changed-elsewhere");
    await expect(choice).toBeVisible();
    await expect(editor(win, "space")).toContainText("unanswered");
    await choice.getByRole("button", { name: "Keep both" }).click();
    await expect.poll(() => readFile(file, "utf8")).toContain("unanswered");
  } finally {
    await launched.close();
  }
});

test("a note with Windows line ends keeps them: opening it is not an edit, and typing in it changes nothing else", async () => {
  let id = "";
  const crlf = "# Stoicism\r\n\r\nline one\r\nline two\r\n";
  const launched = await launch({
    before: async (home) => {
      id = await seeded(home);
      await mkdir(seedDir(home, id), { recursive: true });
      await writeFile(join(seedDir(home, id), "space.md"), crlf);
    },
  });
  try {
    const win = await launched.app.firstWindow();
    await openStoicism(win);
    await expect(editor(win, "space")).toContainText("line two");
    // Undo straight after opening has nothing to undo, so nothing is written back.
    await editor(win, "space").click();
    await win.keyboard.press("Control+z");
    await win.waitForTimeout(1500);
    expect(await readFile(join(seedDir(launched.home, id), "space.md"), "utf8")).toBe(crlf);
    await win.keyboard.press("Control+End");
    await win.keyboard.type("x");
    await expect.poll(() => readFile(join(seedDir(launched.home, id), "space.md"), "utf8")).toBe(`${crlf}x`);
  } finally {
    await launched.close();
  }
});

test("with many notes the jump list stays small and can be filtered, and the cards keep the panel", async () => {
  const launched = await launch({
    before: async (home) => {
      await seed(home, async (s) => {
        const id = await s.space("Big", { Area: Array.from({ length: 30 }, (_, n) => `Idea ${String(n).padStart(2, "0")}`) });
        const handle = s.record.space(id as never);
        for (const idea of (await handle.state()).areas[0]!.ideas) await handle.startNote({ idea: idea.id });
      });
    },
  });
  try {
    const win = await launched.app.firstWindow();
    await space(win, "Big").getByRole("button").first().click();
    await expect(panel(win)).toBeVisible();
    const list = panel(win).getByRole("navigation", { name: "Jump to a note" });
    await expect(list.getByRole("button")).toHaveCount(31);
    expect((await list.boundingBox())!.height).toBeLessThan(90);
    expect((await panel(win).getByTestId("notes-scroll").boundingBox())!.height).toBeGreaterThan(300);
    await panel(win).getByRole("searchbox", { name: "Filter the notes" }).fill("idea 07");
    await expect(list.getByRole("button")).toHaveCount(1);
    await list.getByRole("button").click();
    await expect(panel(win).locator("[data-note]").filter({ hasText: "Idea 07" }).first()).toHaveAttribute("data-open", "true");
  } finally {
    await launched.close();
  }
});

/** The notes panel beside a Space's pages: writing, saving, the cards, reopening, maths, the keyboard. */
import { readFile } from "node:fs/promises";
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
    await handle.startNote({ idea: dichotomy.id });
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
    await expect(idea).toContainText("Nothing written yet");

    await editor(win, "space").click();
    await win.keyboard.press("Control+End");
    await win.keyboard.type("Read Epictetus this week.");
    await expect(book.getByTestId("note-status")).toHaveText("Saved");

    await idea.getByRole("button", { name: /Dichotomy/ }).click();
    await expect(idea).toHaveAttribute("data-open", "true");
    const dichotomy = idea.getAttribute("data-note");
    await idea.locator(".cm-content").click();
    await win.keyboard.press("Control+End");
    await win.keyboard.type("What is up to us is my judgement.");
    await expect(idea.getByTestId("note-status")).toHaveText("Saved");
    // A closed card shows its first line.
    await idea.getByRole("button", { name: /Dichotomy/ }).click();
    await expect(idea).toContainText("What is up to us is my judgement.");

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

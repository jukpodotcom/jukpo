/** The notes beside a Space's pages: the rail, the panel and its width, the note picker, writing, saving, reopening, maths, the keyboard. */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { shot, space, windowUp } from "../support/ui";
import { scratchDir } from "../support/scratch";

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
const rail = (win: Page) => win.getByTestId("notes-rail");
/** The Space page, with the notes panel open (from the rail, if it is closed). */
const openStoicism = async (win: Page) => {
  await space(win, "Stoicism").getByRole("button").first().click();
  await expect(win.getByTestId("space-title")).toHaveText("Stoicism");
  await expect(panel(win).or(rail(win))).toBeVisible();
  if (await rail(win).isVisible()) await rail(win).getByRole("button").click();
  await expect(panel(win)).toBeVisible();
};
const editor = (win: Page, note: string) => win.locator(`[data-note="${note}"] .cm-content`);
const picker = (win: Page) => panel(win).getByTestId("note-picker");
/** Chooses a note from the picker by its title. */
const pick = async (win: Page, title: string) => {
  await picker(win).click();
  await win.getByRole("listbox", { name: "Notes" }).getByRole("option", { name: new RegExp(`^${title}`) }).click();
  await expect(picker(win)).toContainText(title);
};

test("the notes start as a rail; open, write in the Space notebook, pick an idea's note, and find both after the app is closed and opened again", async () => {
  let id = "";
  const launched = await launch({ before: async (home) => void (id = await seeded(home)) });
  try {
    let win = await launched.app.firstWindow();
    await space(win, "Stoicism").getByRole("button").first().click();
    // Closed by default: a rail that says how many notes have writing.
    await expect(rail(win)).toBeVisible();
    await expect(panel(win)).toHaveCount(0);
    await expect(rail(win).getByTestId("notes-count")).toHaveText("1");
    await rail(win).getByRole("button").click();
    // Opened, the Space notebook is shown and the focus is on the picker, not in the note.
    await expect(picker(win)).toContainText("Space notebook");
    await expect(picker(win)).toBeFocused();
    await expect(panel(win).getByTestId("note-purpose")).toBeVisible();

    await editor(win, "space").click();
    await win.keyboard.press("ControlOrMeta+End");
    await win.keyboard.type("Read Epictetus this week.");
    await expect(panel(win).getByTestId("note-status")).toHaveText("Saved");
    await expect(panel(win).getByTestId("note-purpose")).toHaveCount(0);

    // The picker lists every idea under its area, saying which have writing.
    await picker(win).click();
    const list = win.getByRole("listbox", { name: "Notes" });
    await expect(list.getByRole("group", { name: "Space" })).toContainText("Read Epictetus this week.");
    await expect(list.getByRole("group", { name: "Control" }).getByRole("option")).toHaveCount(2);
    await expect(list.getByRole("option", { name: /^Dichotomy/ })).toContainText("Some things are up to us");
    await expect(list.getByRole("option", { name: /^Premeditation/ })).toContainText("No note");
    await list.getByRole("option", { name: /^Dichotomy/ }).click();
    const dichotomy = await panel(win).locator("[data-note]").getAttribute("data-note");
    // Chosen by the learner: the cursor is in it.
    await expect(editor(win, dichotomy!)).toBeFocused();
    await win.keyboard.press("ControlOrMeta+End");
    await win.keyboard.type(" What is up to us is my judgement.");
    await expect(panel(win).getByTestId("note-status")).toHaveText("Saved");

    // On disk: plain Markdown, the title line first.
    const notes = join(launched.home, "record", "spaces", id, "notes");
    await expect.poll(() => readFile(join(notes, "space.md"), "utf8")).toBe("# Stoicism\n\nRead Epictetus this week.");

    // Closed and opened again: the panel is open as it was left.
    win = await (await launched.reopen()).firstWindow();
    await openStoicism(win);
    await expect(editor(win, "space")).toContainText("Read Epictetus this week.");
    await pick(win, "Dichotomy");
    await expect(editor(win, dichotomy!)).toContainText("What is up to us is my judgement.");
  } finally {
    await launched.close();
  }
});

test("an idea with no note says what a note is for and starts one; the idea's page shows its own note", async () => {
  const launched = await launch({ before: async (home) => void (await seeded(home)) });
  try {
    const win = await launched.app.firstWindow();
    await openStoicism(win);
    await pick(win, "Premeditation");
    const empty = panel(win).getByTestId("no-note");
    await expect(empty).toContainText("No note for Premeditation yet");
    await empty.getByRole("button", { name: "Start a note" }).click();
    await expect(panel(win).locator(".cm-content")).toBeFocused();
    await win.keyboard.press("ControlOrMeta+End");
    await win.keyboard.type("Imagine it going wrong.");
    await expect(panel(win).getByTestId("note-status")).toHaveText("Saved");
    // On the idea's page, the panel shows that idea's note, listed first as "This idea".
    await win.locator("[data-idea-chip]").first().click();
    await expect(win.getByTestId("idea-head")).toBeVisible();
    await expect(picker(win)).toContainText("Dichotomy");
    await picker(win).click();
    await expect(win.getByRole("listbox", { name: "Notes" }).getByRole("group", { name: "This idea" })).toContainText("Dichotomy");
  } finally {
    await launched.close();
  }
});

test("the panel is resized by its edge, with the mouse or the keyboard; the width is remembered, a double click resets it, and closing it mid-drag keeps the width it had", async () => {
  const launched = await launch({ before: async (home) => void (await seeded(home)) });
  try {
    let win = await launched.app.firstWindow();
    // The panel may be at most the room of the page's row less what the page keeps (360). In the first window (960 wide) the sidebar leaves a row of 720, so the panel could not pass 360 and a drag to 460 would stop there; with the sidebar collapsed the row has room for every width this test asks for.
    await openStoicism(win);
    await win.getByRole("button", { name: "Collapse the sidebar" }).click();
    await expect.poll(() => panel(win).evaluate((el) => el.parentElement!.getBoundingClientRect().width)).toBeGreaterThanOrEqual(900);
    const width = async () => Math.round((await panel(win).boundingBox())!.width);
    await expect.poll(width).toBe(360);
    const handle = () => panel(win).getByRole("separator", { name: "Resize the notes" });
    // The sidebar's collapse slides the panel's edge: wait until it is still before pressing on it, or the drag starts where the edge was.
    let last = -1;
    await expect.poll(async () => {
      const x = Math.round((await handle().boundingBox())!.x);
      const still = x === last;
      last = x;
      return still;
    }).toBe(true);
    const box = (await handle().boundingBox())!;
    await win.mouse.move(box.x + box.width / 2, box.y + 200);
    await win.mouse.down();
    await win.mouse.move(box.x + box.width / 2 - 60, box.y + 200, { steps: 4 });
    await win.mouse.move(box.x + box.width / 2 - 100, box.y + 200, { steps: 4 });
    await win.mouse.up();
    await expect.poll(width).toBe(460);
    // The keyboard: Left widens, Right narrows, Home is the narrowest.
    await handle().focus();
    await win.keyboard.press("ArrowLeft");
    await expect.poll(width).toBe(476);
    await win.keyboard.press("Home");
    await expect.poll(width).toBe(280);
    await win.keyboard.press("Shift+ArrowLeft");
    await expect.poll(width).toBe(344);
    // Closing the app before the width is written would lose it: wait for the device file to say so.
    await expect.poll(async () => JSON.parse(await readFile(join(launched.home, "notes.json"), "utf8").catch(() => "{}")).panelWidth).toBe(344);
    // The app starts on Home with the sidebar still collapsed; on the Space, the panel is open.
    win = await (await launched.reopen()).firstWindow();
    await windowUp(win);
    await win.getByRole("button", { name: "Show the sidebar" }).click();
    await openStoicism(win);
    await win.getByRole("button", { name: "Collapse the sidebar" }).click();
    await expect.poll(() => panel(win).evaluate((el) => el.parentElement!.getBoundingClientRect().width)).toBeGreaterThanOrEqual(900);
    await expect(panel(win)).toBeVisible();
    await expect.poll(width).toBe(344);
    await handle().dblclick();
    await expect.poll(width).toBe(360);
    // Closing the panel mid-drag (Ctrl+Shift+N) ends the drag where it began: the cursor is the page's again at once, and the later release changes no width.
    const at = (await handle().boundingBox())!;
    await win.mouse.move(at.x + at.width / 2, at.y + 200);
    await win.mouse.down();
    await win.mouse.move(at.x + at.width / 2 - 80, at.y + 200, { steps: 4 });
    await expect.poll(width).toBe(440);
    await expect.poll(() => win.evaluate(() => document.body.style.cursor)).toBe("col-resize");
    await win.keyboard.press("ControlOrMeta+Shift+N");
    await expect(panel(win)).toHaveCount(0);
    await expect.poll(() => win.evaluate(() => document.body.style.cursor)).toBe("");
    await win.mouse.move(at.x + at.width / 2 - 120, at.y + 200, { steps: 4 });
    await win.mouse.up();
    await win.keyboard.press("ControlOrMeta+Shift+N");
    await expect(panel(win)).toBeVisible();
    await expect.poll(width).toBe(360);
    await expect.poll(async () => JSON.parse(await readFile(join(launched.home, "notes.json"), "utf8")).panelWidth).toBe(360);
  } finally {
    await launched.close();
  }
});

test("the panel's open or closed state is remembered, and the rail, the close button and Ctrl+Shift+N toggle it", async () => {
  const launched = await launch({ before: async (home) => void (await seeded(home)) });
  try {
    let win = await launched.app.firstWindow();
    await openStoicism(win);
    await panel(win).getByRole("button", { name: "Close the notes" }).click();
    await expect(panel(win)).toHaveCount(0);
    await expect(rail(win).getByRole("button")).toBeFocused();
    win = await (await launched.reopen()).firstWindow();
    await space(win, "Stoicism").getByRole("button").first().click();
    await expect(win.getByTestId("space-title")).toHaveText("Stoicism");
    await expect(rail(win)).toBeVisible();
    // The keyboard opens it and puts the cursor in the shown note; again, and it closes.
    await win.keyboard.press("ControlOrMeta+Shift+N");
    await expect(panel(win)).toBeVisible();
    await expect(editor(win, "space")).toBeFocused();
    await win.keyboard.type("typed at once");
    await win.keyboard.press("ControlOrMeta+Shift+N");
    await expect(panel(win)).toHaveCount(0);
    await win.keyboard.press("ControlOrMeta+Shift+N");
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
    await win.keyboard.press("ControlOrMeta+End");
    await win.keyboard.type("Area is $\\pi r^2$ and **bold**\n\n$$\n\\int_0^1 x\\,dx\n$$\n\nlast line");
    const content = editor(win, "space");
    await expect(content.locator(".katex")).toHaveCount(2);
    // The source of the line with the cursor is not shown rendered; the others are (a drawn formula keeps its source only
    // inside KaTeX's hidden MathML, never with its dollars).
    await expect(content).not.toContainText("$\\pi");
    await expect(content).not.toContainText("$$");
    await expect(content.getByText("bold", { exact: true })).toHaveCSS("font-weight", "700");
    await expect(content).not.toContainText("**bold**");
    // Up from the last line, past the blank one, the cursor enters the drawn block and its source opens.
    await win.keyboard.press("ArrowUp");
    await win.keyboard.press("ArrowUp");
    await expect(content).toContainText("$$\\int_0^1 x\\,dx$$");
    await expect(content.locator(".katex")).toHaveCount(1);
    // A press on the drawn formula opens its source too.
    const formula = (await content.locator(".katex").boundingBox())!;
    await win.mouse.click(formula.x + formula.width / 2, formula.y + formula.height / 2);
    await expect(content).toContainText("$\\pi r^2$");
    await expect(content).not.toContainText("$$");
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
    const book = panel(win);
    await editor(win, "space").click();
    await win.keyboard.press("ControlOrMeta+End");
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
    await win.keyboard.press("ControlOrMeta+End");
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

test("Add a note from an idea in the areas list makes it, shows it, ready to type in", async () => {
  let id = "";
  const launched = await launch({ before: async (home) => void (id = await seeded(home)) });
  try {
    const win = await launched.app.firstWindow();
    await openStoicism(win);
    await win.getByRole("button", { name: "Add a note to Premeditation" }).click();
    const card = panel(win).locator("section[aria-label='Premeditation']");
    await expect(picker(win)).toContainText("Premeditation");
    await expect(card.locator(".cm-content")).toBeFocused();
    await win.keyboard.press("ControlOrMeta+End");
    await win.keyboard.type("Imagine it going wrong.");
    await expect(panel(win).getByTestId("note-status")).toHaveText("Saved");
    await expect(win.getByRole("button", { name: "Open the note of Premeditation" })).toBeVisible();
    const files = await readdir(join(seedDir(launched.home, id), "ideas"));
    expect(files).toHaveLength(2);
  } finally {
    await launched.close();
  }
});

test("export writes the Space as a folder of Markdown files into the folder the learner picks", async () => {
  const launched = await launch({ before: async (home) => void (await seeded(home)) });
  const target = await scratchDir("jukpo-e2e-export-");
  try {
    const win = await launched.app.firstWindow();
    await openStoicism(win);
    await launched.app.evaluate(({ dialog }, p) => {
      (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, target);
    await editor(win, "space").click();
    await win.keyboard.press("ControlOrMeta+End");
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

test("notes are in the search: the Notes group, the path, and the match in the note's text; choosing one opens it on All notes", async () => {
  const launched = await launch({ before: async (home) => void (await seeded(home)) });
  try {
    const win = await launched.app.firstWindow();
    await win.getByRole("button", { name: "Search", exact: true }).first().click();
    await win.getByRole("combobox", { name: "Search Spaces, areas and ideas" }).fill("mitochondria");
    const hit = win.getByRole("group", { name: "Notes" }).getByRole("option");
    await expect(hit).toHaveCount(1);
    await expect(hit).toContainText("Stoicism › Dichotomy");
    await expect(hit.getByTestId("note-snippet")).toContainText("mitochondria of Stoic ethics");
    // A note opens on All notes, the cursor in it.
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("notes-page-title")).toHaveText("All notes");
    await expect(win.getByTestId("note-pane").locator("section[aria-label='Dichotomy'] .cm-content")).toBeFocused();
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
    await win.keyboard.press("ControlOrMeta+End");
    await win.keyboard.type("alpha beta gamma");
    await win.keyboard.press("ControlOrMeta+z");
    await expect(editor(win, "space")).not.toContainText("alpha beta gamma");
    await win.keyboard.press("ControlOrMeta+Shift+z");
    await expect(editor(win, "space")).toContainText("alpha beta gamma");
    // Bold from the keyboard: the marks go when the cursor leaves the line.
    await win.keyboard.press("Home");
    // the next word: Ctrl+Shift+Right, and Option+Shift+Right on a Mac (where Cmd goes to the line end)
    await win.keyboard.press(`${process.platform === "darwin" ? "Alt" : "Control"}+Shift+ArrowRight`);
    await win.keyboard.press("ControlOrMeta+b");
    await win.keyboard.press("ControlOrMeta+Home");
    await expect(editor(win, "space").getByText("alpha", { exact: true })).toHaveCSS("font-weight", "700");
    // Find in note.
    await win.keyboard.press("ControlOrMeta+f");
    const find = win.getByRole("textbox", { name: "Find in note" });
    await expect(find).toBeFocused();
    await find.fill("gamma");
    await win.keyboard.press("Enter");
    await expect(editor(win, "space").locator(".cm-searchMatch").first()).toBeVisible();
    await win.keyboard.press("Escape");
    // Shift+Tab leaves the editor (it is no trap) for the panel's header; the picker is worked from the keyboard.
    await editor(win, "space").click();
    await win.keyboard.press("Shift+Tab");
    await expect(panel(win).getByRole("button", { name: "Close the notes" })).toBeFocused();
    await picker(win).focus();
    await win.keyboard.press("ArrowDown");
    const finder = win.getByRole("combobox", { name: "Find a note" });
    await expect(finder).toBeFocused();
    await win.keyboard.press("ArrowDown");
    await expect(win.getByRole("option", { name: /^Dichotomy/ })).toHaveAttribute("aria-selected", "true");
    await win.keyboard.press("Escape");
    await expect(picker(win)).toBeFocused();
    await win.keyboard.press("Enter");
    await win.keyboard.type("dich");
    await win.keyboard.press("Enter");
    await expect(picker(win)).toContainText("Dichotomy");
    await expect(panel(win).locator("section[aria-label='Dichotomy'] .cm-content")).toBeFocused();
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
    await win.keyboard.press("ControlOrMeta+End");
    // Typed and the window closed before the pause that saves.
    await win.keyboard.type("last words");
    win = await (await launched.reopen()).firstWindow();
    await openStoicism(win);
    await expect(editor(win, "space")).toContainText("last words");

    // Typed and the page reloaded.
    await editor(win, "space").click();
    await win.keyboard.press("ControlOrMeta+End");
    await win.keyboard.type(" and after a reload");
    await win.reload();
    await openStoicism(win);
    await expect(editor(win, "space")).toContainText("last words and after a reload");

    // A conflict nobody answered: the learner's text is kept in the device folder and the same choice is there next time.
    const file = join(seedDir(launched.home, id), "space.md");
    await expect.poll(() => readFile(file, "utf8")).toContain("after a reload");
    await editor(win, "space").click();
    await win.keyboard.press("ControlOrMeta+End");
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
    await win.keyboard.press("ControlOrMeta+z");
    await win.waitForTimeout(1500);
    expect(await readFile(join(seedDir(launched.home, id), "space.md"), "utf8")).toBe(crlf);
    await win.keyboard.press("ControlOrMeta+End");
    await win.keyboard.type("x");
    await expect.poll(() => readFile(join(seedDir(launched.home, id), "space.md"), "utf8")).toBe(`${crlf}x`);
  } finally {
    await launched.close();
  }
});

test("with many notes the picker finds one by its name, and the editor keeps the panel", async () => {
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
    await rail(win).getByRole("button").click();
    expect((await panel(win).getByTestId("notes-scroll").boundingBox())!.height).toBeGreaterThan(500);
    await picker(win).click();
    const list = win.getByRole("listbox", { name: "Notes" });
    await expect(list.getByRole("option")).toHaveCount(31);
    await win.keyboard.type("idea 07");
    await expect(list.getByRole("option")).toHaveCount(1);
    await expect(list.getByRole("option")).toContainText("Empty");
    await win.keyboard.press("Enter");
    await expect(picker(win)).toContainText("Idea 07");
  } finally {
    await launched.close();
  }
});

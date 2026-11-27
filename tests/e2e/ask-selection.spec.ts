/**
 * Asking the tutor about selected words: from the floating action by the selection, the right-click menu and
 * Ctrl+Shift+A, with a selection made by the mouse or the keyboard; the request carries the words as data; never
 * offered on a question still being answered, offered once it is.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { ASK_MARKER, EXPLAIN_MARKER } from "../../src/core/tutor";
import { TUTOR_ASK, TUTOR_EXPLAIN } from "../support/canned/tutor";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { DAY, open, ring } from "../support/ring";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";

/** What the fake model was sent for the tutor's prompt `marker`, as the JSON data each user message is. */
async function sent(scratch: string, marker: string): Promise<Record<string, unknown>[]> {
  const log = await readFile(join(scratch, "fakebin", "claude.log"), "utf8").catch(() => "");
  return log
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { system?: string; input?: string })
    .filter((e) => e.system?.includes(marker) && e.input)
    .map((e) => JSON.parse(e.input!) as Record<string, unknown>);
}

/** The native menus the main process would open, kept (never shown: a native menu would hold the main process); each as its entries' roles or labels. */
async function catchMenus(app: ElectronApplication) {
  await app.evaluate(({ Menu }) => {
    const g = globalThis as unknown as { menus: Electron.Menu[] };
    g.menus = [];
    Menu.prototype.popup = function (this: Electron.Menu) {
      g.menus.push(this);
    };
  });
  return {
    entries: () => app.evaluate(() => (globalThis as unknown as { menus: Electron.Menu[] }).menus.map((m) => m.items.map((i) => i.role || (i.type === "separator" ? "-" : i.label)))),
    choose: (label: string) => app.evaluate((_e, l) => (globalThis as unknown as { menus: Electron.Menu[] }).menus.at(-1)!.items.find((i) => i.label === l)!.click(), label),
  };
}

/** Selects all the words of `el` (as a reader's selection; the floating action needs the pointer up). */
// Cleared first, so selecting the same words again is still a change the page hears (a selection set to what it already was fires nothing).
const selectAll = (el: ReturnType<Page["locator"]>) =>
  el.evaluate((n) => {
    getSelection()?.removeAllRanges();
    getSelection()?.selectAllChildren(n);
  });

test("words selected in a card: the floating action asks about them, and the request carries them as data", async () => {
  const scratch = await scratchDir("jukpo-e2e-ask-sel-");
  const model = await fakeSpacesModel(scratch, 10);
  const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seed(h, (s) => ring(s))) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await win.getByRole("button", { name: "Skip", exact: true }).click();
    const card = win.getByTestId("card-text").locator("p").first();
    await expect(card).toHaveText("Card one says keys move.");
    await expect(win.getByTestId("selection-toolbar")).toHaveCount(0);

    // Selected with the mouse: the action is by the words, and says nothing on its own until the pointer is up.
    await card.click({ clickCount: 3 });
    const action = win.getByTestId("selection-toolbar");
    await expect(action).toBeVisible();
    await expect(win.getByTestId("selection-status")).toContainText("ask about this");
    await action.getByRole("button", { name: "Ask about this" }).click();
    // The panel opens with the words quoted above an empty, focused ask box.
    await expect(win.getByTestId("tutor-quote")).toContainText("Card one says keys move.");
    const box = win.getByRole("textbox", { name: "Ask anything" });
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("");
    await win.keyboard.type("Why only some?");
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_ASK);
    await expect(win.getByTestId("tutor-reply-about")).toContainText("Card one says keys move.");
    await expect(win.getByTestId("tutor-quote")).toHaveCount(0);
    await expect.poll(async () => (await sent(scratch, ASK_MARKER)).at(-1)).toMatchObject({ question: "Why only some?", passage: "Card one says keys move." });

    // Explain this simpler asks at once.
    await card.click({ clickCount: 3 });
    await win.getByTestId("selection-toolbar").getByRole("button", { name: "Explain this simpler" }).click();
    await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_EXPLAIN);
    await expect.poll(async () => (await sent(scratch, EXPLAIN_MARKER)).at(-1)).toMatchObject({ task: "explain this passage simpler", passage: "Card one says keys move." });
    // The idea asked about without a selection is today's request: no passage.
    await win.getByRole("button", { name: "Explain it simpler" }).click();
    await expect.poll(async () => (await sent(scratch, EXPLAIN_MARKER)).length).toBe(2);
    expect((await sent(scratch, EXPLAIN_MARKER)).at(-1)).not.toHaveProperty("passage");
  } finally {
    await close();
  }
});

test("a question being answered is not offered, by the action, the right-click menu or the shortcut; once answered it is", async () => {
  const scratch = await scratchDir("jukpo-e2e-ask-sel-");
  const model = await fakeSpacesModel(scratch, 10);
  const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seed(h, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY }))) });
  try {
    const win = await app.firstWindow();
    const menus = await catchMenus(app);
    await open(win);
    await win.getByRole("button", { name: "Practice" }).first().click();
    const prompt = win.getByText(/^Which moves when a node joins \(\d\)\?$/);
    await expect(prompt).toBeVisible();

    await selectAll(prompt);
    await prompt.click({ button: "right" });
    // The menu over it is Copy alone, and nothing else offers to ask.
    await expect.poll(menus.entries).toEqual([["copy"]]);
    await win.keyboard.press("Control+Shift+A");
    await expect(win.getByTestId("selection-toolbar")).toHaveCount(0);
    await expect(win.getByTestId("tutor-quote")).toHaveCount(0);
    await expect(win.getByTestId("selection-status")).toHaveText("");

    await win.getByText(/^Right \d$/).click();
    await expect(win.getByRole("button", { name: "Next question" })).toBeVisible();
    // The result is drawn before the question counts as answered (its words are askable only from then), so wait for that.
    await expect(win.getByTestId("ask")).toHaveAttribute("data-askable", "");
    // Answered: the question and its feedback may be asked about, our entries above Copy. Selected again until it holds:
    // the feedback still drawing just after the answer can redraw the words under a selection made too soon.
    await expect(async () => {
      await selectAll(prompt);
      await expect(win.getByTestId("selection-toolbar")).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect(async () => {
      await prompt.click({ button: "right" });
      expect((await menus.entries()).at(-1)).toEqual(["Ask about this", "Explain this simpler", "-", "copy"]);
    }).toPass();
    await menus.choose("Explain this simpler");
    await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_EXPLAIN);
    await expect.poll(async () => (await sent(scratch, EXPLAIN_MARKER)).at(-1)?.["passage"]).toMatch(/^Which moves when a node joins \(\d\)\?/);

    // And the shortcut.
    await selectAll(prompt);
    await expect(win.getByTestId("selection-toolbar")).toBeVisible();
    await win.keyboard.press("Control+Shift+A");
    await expect(win.getByTestId("tutor-quote")).toContainText("Which moves when a node joins");
    await expect(win.getByRole("textbox", { name: "Ask anything" })).toBeFocused();
  } finally {
    await close();
  }
});

test("words selected with the keyboard in the idea's note: Ctrl+Shift+A, announced first", async () => {
  const scratch = await scratchDir("jukpo-e2e-ask-sel-");
  const model = await fakeSpacesModel(scratch, 10);
  const { app, close } = await launch({
    env: model.env,
    before: async (h) => {
      await model.choose(h);
      await seed(h, async (s) => {
        await ring(s, { readCardsAt: Date.now() - 2 * DAY });
        const handle = s.record.space((await s.record.spaces())[0]!.id as never);
        const idea = (await handle.state()).areas[0]!.ideas[0]!;
        await handle.writeNote({ idea: idea.id }, "# Ring\n\nMy words about the ring.", await handle.startNote({ idea: idea.id }));
      });
    },
  });
  try {
    const win = await app.firstWindow();
    const menus = await catchMenus(app);
    await open(win);
    // Opened from the keyboard, the cursor in the note; the last line selected with Shift+Home.
    await win.keyboard.press("Control+Shift+N");
    const editor = win.getByTestId("notes-panel").locator(".cm-content").first();
    await expect(editor).toBeFocused();
    await win.keyboard.press("Control+End");
    await win.keyboard.press("Shift+Home");
    await expect(win.getByTestId("selection-status")).toContainText("Ctrl+Shift+A");
    // In the note's editor the menu keeps its editing entries, ours above them.
    await expect(async () => {
      await editor.locator(".cm-line").last().click({ button: "right" });
      expect((await menus.entries()).at(-1)?.slice(0, 4)).toEqual(["Ask about this", "Explain this simpler", "-", "cut"]);
    }).toPass();
    await win.keyboard.press("Escape");
    // The menu gone, the editor has the keys again before the selection is made.
    await expect(win.getByTestId("selection-toolbar")).toHaveCount(0);
    await editor.focus();
    await expect(editor).toBeFocused();
    await win.keyboard.press("Control+End");
    await win.keyboard.press("Shift+Home");
    // The shortcut acts on the selection the toolbar has taken in: wait for it to be back before pressing.
    await expect(win.getByTestId("selection-status")).toContainText("Ctrl+Shift+A");
    await expect(win.getByTestId("selection-toolbar")).toBeVisible();
    await win.keyboard.press("Control+Shift+A");
    await expect(win.getByTestId("tutor-quote")).toContainText("My words about the ring.");
    await expect(win.getByRole("textbox", { name: "Ask anything" })).toBeFocused();
    await win.keyboard.type("Is this right?");
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_ASK);
    await expect.poll(async () => (await sent(scratch, ASK_MARKER)).at(-1)).toMatchObject({ question: "Is this right?", passage: "My words about the ring." });
  } finally {
    await close();
  }
});

/**
 * Asking the tutor about selected words: from the floating action by the selection, the right-click menu and
 * Ctrl+Shift+A, with a selection made by the mouse or the keyboard; the request carries the words as data; never
 * offered on a question still being answered, offered once it is. Words from a lesson card say which card, and
 * bring it back into view.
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

/**
 * The native menus the main process would open, kept (never shown: a native menu would hold the main process); each as
 * its entries' roles or labels.
 */
async function catchMenus(app: ElectronApplication) {
  await app.evaluate(({ Menu }) => {
    const g = globalThis as unknown as { menus: Electron.Menu[] };
    g.menus = [];
    Menu.prototype.popup = function (this: Electron.Menu) {
      g.menus.push(this);
    };
  });
  return {
    entries: () =>
      app.evaluate(() =>
        (globalThis as unknown as { menus: Electron.Menu[] }).menus.map((m) =>
          m.items.map((i) => i.role || (i.type === "separator" ? "-" : i.label)),
        ),
      ),
    choose: (label: string) =>
      app.evaluate(
        (_e, l) =>
          (globalThis as unknown as { menus: Electron.Menu[] }).menus
            .at(-1)!
            .items.find((i) => i.label === l)!
            .click(),
        label,
      ),
  };
}

/** Selects all the words of `el` (as a reader's selection; the floating action needs the pointer up). */
// Cleared first, so selecting the same words again is still a change the page hears (a selection set to what it already
// was fires nothing).
const selectAll = (el: ReturnType<Page["locator"]>) =>
  el.evaluate((n) => {
    getSelection()?.removeAllRanges();
    getSelection()?.selectAllChildren(n);
  });

test(
  "words selected in a card: " + "the floating action asks " + "about them, and the " + "request carries them as data",
  async () => {
    const scratch = await scratchDir("jukpo-e2e-ask-sel-");
    const model = await fakeSpacesModel(scratch);
    const { app, close } = await launch({
      env: model.env,
      before: async (h) => (await model.choose(h), await seed(h, (s) => ring(s))),
    });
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
      await expect(win.getByTestId("tutor-quote").getByTestId("quoted-from")).toHaveText("Card 1 · The lesson");
      await win.keyboard.type("Why only some?");
      await win.keyboard.press("Enter");
      await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_ASK);
      await expect(win.getByTestId("tutor-reply-about")).toContainText("Card one says keys move.");
      await expect(win.getByTestId("tutor-quote")).toHaveCount(0);
      await expect
        .poll(async () => (await sent(scratch, ASK_MARKER)).at(-1))
        .toMatchObject({ question: "Why only some?", passage: "Card one says keys move." });

      // Explain this simpler asks at once.
      await card.click({ clickCount: 3 });
      await win.getByTestId("selection-toolbar").getByRole("button", { name: "Explain this simpler" }).click();
      await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_EXPLAIN);
      await expect
        .poll(async () => (await sent(scratch, EXPLAIN_MARKER)).at(-1))
        .toMatchObject({ task: "explain this passage simpler", passage: "Card one says keys move." });
      // The idea asked about without a selection is today's request: no passage.
      await win.getByRole("button", { name: "Explain it simpler" }).click();
      await expect.poll(async () => (await sent(scratch, EXPLAIN_MARKER)).length).toBe(2);
      expect((await sent(scratch, EXPLAIN_MARKER)).at(-1)).not.toHaveProperty("passage");
    } finally {
      await close();
    }
  },
);

test(
  "a question being answered is " +
    "not offered, by the action, " +
    "the right-click menu or the " +
    "shortcut; once answered it is",
  async () => {
    const scratch = await scratchDir("jukpo-e2e-ask-sel-");
    const model = await fakeSpacesModel(scratch);
    const { app, close } = await launch({
      env: model.env,
      before: async (h) => (
        await model.choose(h),
        await seed(h, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY }))
      ),
    });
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
      // The result is drawn before the question counts as answered (its words are askable only from then), so wait for
      // that.
      await expect(win.getByTestId("ask")).toHaveAttribute("data-askable", "");
      // Answered: the question and its feedback may be asked about, our entries above Copy. Selected again until it
      // holds: the feedback still drawing just after the answer can redraw the words under a selection made too soon.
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
      await expect
        .poll(async () => (await sent(scratch, EXPLAIN_MARKER)).at(-1)?.["passage"])
        .toMatch(/^Which moves when a node joins \(\d\)\?/);

      // And the shortcut.
      await selectAll(prompt);
      await expect(win.getByTestId("selection-toolbar")).toBeVisible();
      await win.keyboard.press("Control+Shift+A");
      await expect(win.getByTestId("tutor-quote")).toContainText("Which moves when a node joins");
      await expect(win.getByRole("textbox", { name: "Ask anything" })).toBeFocused();
      // Not a card's words: nothing says where they came from.
      await expect(win.getByTestId("quoted-from")).toHaveCount(0);
    } finally {
      await close();
    }
  },
);

test("words selected with the keyboard in the idea's note: Ctrl+Shift+A, announced first", async () => {
  const scratch = await scratchDir("jukpo-e2e-ask-sel-");
  const model = await fakeSpacesModel(scratch);
  const { app, close } = await launch({
    env: model.env,
    before: async (h) => {
      await model.choose(h);
      await seed(h, async (s) => {
        await ring(s, { readCardsAt: Date.now() - 2 * DAY });
        const handle = s.record.space((await s.record.read()).spaces[0]!.id as never);
        const idea = (await handle.state()).areas[0]!.ideas[0]!;
        await handle.notes.write(
          { idea: idea.id },
          "# Ring\n\nMy words about the ring.",
          await handle.notes.start({ idea: idea.id }),
        );
      });
    },
  });
  try {
    const win = await app.firstWindow();
    const menus = await catchMenus(app);
    await open(win);
    // Opened from the keyboard, the cursor in the note; the last line selected with Shift+Home.
    await win.keyboard.press("Control+Shift+N");
    const editor = win.getByTestId("notes-panel").getByTestId("note-text").first();
    await expect(editor).toBeFocused();
    await win.keyboard.press("Control+End");
    await win.keyboard.press("Shift+Home");
    await expect(win.getByTestId("selection-status")).toContainText("Ctrl+Shift+A");
    // In the note's editor the menu keeps its editing entries, ours above them.
    await expect(async () => {
      await editor.locator(".cm-line").last().click({ button: "right" });
      expect((await menus.entries()).at(-1)?.slice(0, 4)).toEqual([
        "Ask about this",
        "Explain this simpler",
        "-",
        "cut",
      ]);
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
    await expect(win.getByTestId("quoted-from")).toHaveCount(0);
    await win.keyboard.type("Is this right?");
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_ASK);
    await expect
      .poll(async () => (await sent(scratch, ASK_MARKER)).at(-1))
      .toMatchObject({ question: "Is this right?", passage: "My words about the ring." });
  } finally {
    await close();
  }
});

test(
  "words asked about from card 2 " +
    "say so under the " +
    "quote and the " +
    "reply, and the chip brings the " +
    "card back with the words shown",
  async () => {
    const scratch = await scratchDir("jukpo-e2e-ask-sel-");
    const model = await fakeSpacesModel(scratch);
    // A long third card, so the second is out of view once the tutor is.
    const long = Array.from(
      { length: 40 },
      (_, i) => `Line ${i + 1} of card three says the rest stay where they are.`,
    ).join("\n\n");
    const text = {
      opener: "Suppose a node joins. What moves?",
      card: "Card one says keys move.",
      more: ["Card two says few move.", long] as const,
    };
    const { app, close } = await launch({
      env: model.env,
      before: async (h) => (
        await model.choose(h),
        await seed(h, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY, text }))
      ),
    });
    try {
      const win = await app.firstWindow();
      await open(win);
      await win.getByRole("button", { name: "Read the lesson" }).click();
      const two = win.getByRole("region", { name: "Card 2 of 3" });
      const words = two.getByTestId("card-text").locator("p").first();
      await expect(words).toHaveText("Card two says few move.");
      await words.scrollIntoViewIfNeeded();
      await selectAll(words);
      await win.getByTestId("selection-toolbar").getByRole("button", { name: "Ask about this" }).click();

      // Under the quote: the card, by its place in the lesson, named for what pressing it does.
      const chip = win.getByTestId("tutor-quote").getByRole("button", { name: "Show these words in card 2" });
      await expect(chip).toHaveText("Card 2 · The lesson");
      await expect(two).not.toBeInViewport();
      await chip.click();
      await expect(two).toBeInViewport();
      // The words are shown in the selection's colour for a moment, never selected (the toolbar stays away).
      expect(await win.evaluate(() => [...CSS.highlights.get("quoted")!][0]!.toString())).toBe(
        "Card two says few move.",
      );
      await expect(win.getByTestId("selection-toolbar")).toHaveCount(0);
      await expect.poll(() => win.evaluate(() => CSS.highlights.has("quoted")), { timeout: 4000 }).toBe(false);

      // Asked: the reply about them says where they came from too, and brings them back the same way.
      await win.getByRole("textbox", { name: "Ask anything" }).fill("Why few?");
      await win.keyboard.press("Enter");
      await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_ASK);
      await expect(win.getByTestId("tutor-quote")).toHaveCount(0);
      await win.getByTestId("tutor").scrollIntoViewIfNeeded();
      await expect(two).not.toBeInViewport();
      await win.getByTestId("tutor-reply").getByRole("button", { name: "Show these words in card 2" }).click();
      await expect(two).toBeInViewport();

      // Words asked about from the opener are not a card's: no chip.
      const opener = win.getByTestId("lesson-opener").locator("p").first();
      await opener.scrollIntoViewIfNeeded();
      await selectAll(opener);
      await win.getByTestId("selection-toolbar").getByRole("button", { name: "Ask about this" }).click();
      await expect(win.getByTestId("tutor-quote")).toContainText("Suppose a node joins.");
      await expect(win.getByTestId("tutor-quote").getByTestId("quoted-from")).toHaveCount(0);
    } finally {
      await close();
    }
  },
);

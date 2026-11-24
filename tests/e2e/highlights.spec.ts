/** An idea's note, highlights and the tutor, on the idea page with the notes panel beside it. */
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { TUTOR_ASK, TUTOR_EXPLAIN } from "../support/canned/tutor";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { DAY, ring } from "../support/ring";
import { windowUp } from "../support/ui";
import { seed } from "../support/seed";

const MIN = 60_000;

/** The idea page. The notes panel is beside it, so the idea is named by its chip, not by its name. */
async function open(win: Page) {
  win.setDefaultTimeout(5000);
  await windowUp(win);
  await win.locator('[data-recent="Hashing"]').click();
  await win.locator("[data-area]").first().waitFor();
  const toggle = win.getByRole("button", { name: "Show the ideas of Partitioning" });
  if (await toggle.isVisible()) await toggle.click();
  await win.locator("[data-idea-chip]").first().click();
  await expect(win.getByTestId("idea-head")).toBeVisible();
}

/** The ring idea read two days ago, with a note of the learner's own; `readNoteAt` says when the note was last read on this device (null: never). */
async function seeded(home: string, readNoteAt: number | null, options: { notebook?: boolean } = {}) {
  await seed(home, async (s) => {
    await ring(s, { readCardsAt: Date.now() - 2 * DAY });
    const spaces = await s.record.spaces();
    const handle = s.record.space(spaces[0]!.id as never);
    const idea = (await handle.state()).areas[0]!.ideas[0]!;
    const note = await handle.startNote({ idea: idea.id });
    await handle.writeNote({ idea: idea.id }, "# Ring\n\nMy words about the ring.", note);
    if (options.notebook) await handle.writeNote("space", "# Hashing\n\nLinks and plans.", await handle.readNote("space"));
    if (readNoteAt !== null) await writeFile(join(home, "notes.json"), `${JSON.stringify({ format: 1, panelOpen: false, hintSeen: 0, reads: { [`idea:${idea.id}`]: { at: readNoteAt, open: false } }, dismissed: {} })}\n`);
  });
}

/** Opens the notes panel from its rail (it starts closed). */
async function openNotes(win: Page) {
  await win.getByTestId("notes-rail").getByRole("button").click();
  await expect(win.getByTestId("notes-panel")).toBeVisible();
}

const select = (win: Page, from: number, to: number) =>
  win.evaluate(([a, b]) => {
    const p = document.querySelector('[data-testid="card-text"] p')!;
    const node = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()!;
    const range = document.createRange();
    range.setStart(node, a!);
    range.setEnd(node, b!);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  }, [from, to]);

test("highlight a sentence, write beside another, and see both again when re-reading, and under the note", async () => {
  const { app, close } = await launch({ before: (h) => seeded(h, null) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await openNotes(win);
    await win.getByRole("button", { name: "Read the lesson" }).click();
    // The note's editor is loaded beside the page first: mounting it would clear a selection made before.
    await expect(win.getByTestId("notes-panel").locator(".cm-content").first()).toBeVisible();
    await select(win, 0, 8);
    // Escape puts the bar away; the selection brings it back.
    await expect(win.getByTestId("highlight-bar")).toBeVisible();
    await win.keyboard.press("Escape");
    await expect(win.getByTestId("highlight-bar")).toHaveCount(0);
    await select(win, 0, 8);
    await win.getByRole("button", { name: "Highlight", exact: true }).click();
    await expect(win.getByTestId("highlights").first()).toContainText("Card one");
    await expect(win.getByTestId("highlight").first()).toHaveText("Card one");
    await win.getByRole("button", { name: "Back to this idea" }).click();
    await win.getByRole("button", { name: "Read the lesson" }).click();
    await expect(win.getByTestId("highlight").first()).toHaveText("Card one");
    // Beside the second card, with a margin note.
    await win.evaluate(() => {
      const p = document.querySelectorAll('[data-testid="card-text"] p')[1]!;
      const node = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()!;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, 8);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
    });
    await win.getByRole("button", { name: "Write beside it" }).click();
    await win.getByRole("textbox", { name: "Beside it" }).fill("Why few?");
    await win.getByRole("button", { name: "Keep" }).click();
    const reading = win.getByTestId("lesson-reading");
    await expect(reading.getByTestId("margin-note")).toHaveText("Why few?");
    // Gathered under the idea's note in the panel.
    await expect(win.getByTestId("notes-panel").getByText("Why few?")).toBeVisible();
    // Taken off.
    await win.getByRole("button", { name: /Remove highlight: Card one/ }).first().click();
    await expect(reading.getByTestId("highlights").first()).not.toContainText("Card one");
    // After reading a finished lesson, the way on is practice, not only back.
    await reading.getByRole("button", { name: "Practice", exact: true }).click();
    await expect(win.getByRole("region", { name: "Practice" })).toBeVisible();
  } finally {
    await close();
  }
});

test("the rail, opening the panel, and the note the page shows beside the idea are not read until the learner chooses it", async () => {
  const { app, close } = await launch({ before: (h) => seeded(h, null, { notebook: true }) });
  try {
    const win = await app.firstWindow();
    await open(win);
    // The panel opened from its rail shows the idea's note, by the page's doing: the focus is on the picker, not in the note.
    await openNotes(win);
    await expect(win.getByTestId("notes-panel").locator("[data-note] .cm-content")).toContainText("My words about the ring.");
    await expect(win.getByTestId("note-picker")).toBeFocused();
    await win.getByRole("button", { name: "Practice" }).first().click();
    await expect(win.getByTestId("practice-tag")).toHaveCount(0);
    await win.getByText(/^Right \d$/).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await expect(win.getByTestId("thats-today")).toBeVisible();
  } finally {
    await close();
  }
});

test("a question asked while the learner has the note open is practice, with the tag and the feedback line, and closing the panel changes nothing", async () => {
  const open1 = await launch({ before: (h) => seeded(h, null) });
  try {
    const win = await open1.app.firstWindow();
    await open(win);
    await openNotes(win);
    // The learner puts the cursor in the idea's note: it is being read.
    await win.getByTestId("notes-panel").locator("[data-note] .cm-content").click();
    await win.getByRole("button", { name: "Practice" }).first().click();
    await expect(win.getByTestId("practice-tag")).toContainText("You read this");
    await expect(win.getByTestId("practice-tag")).toContainText("it’s a recall again");
    // Closing the panel before answering does not change this.
    await win.getByRole("button", { name: "Close the notes" }).click();
    await win.getByText(/^Right \d$/).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await expect(win.getByTestId("practice-note")).toContainText("Nicely done");
    await win.getByRole("button", { name: "Next question" }).click();
    await expect(win.getByTestId("practice-tag")).toContainText("You read this");
  } finally {
    await open1.close();
  }
});

test("a note read 31 minutes back no longer makes an answer practice", async () => {
  let at = 0;
  const { app, close } = await launch({
    before: async (h) => {
      at = Date.now() - 31 * MIN;
      await seeded(h, at);
    },
  });
  try {
    const win = await app.firstWindow();
    await open(win);
    // The panel is closed (as the seed left it): nothing is being read, and the last reading is outside the window.
    await expect(win.getByTestId("notes-panel")).toHaveCount(0);
    await win.getByRole("button", { name: "Practice" }).first().click();
    await expect(win.getByTestId("practice-tag")).toHaveCount(0);
    await win.getByText(/^Right \d$/).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await expect(win.getByTestId("thats-today")).toBeVisible();
  } finally {
    await close();
  }
});

test("Explain it simpler and Ask anything stream a reply from the model", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-tutor-"));
  const model = await fakeSpacesModel(scratch, 10);
  const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seeded(h, null)) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Ask about this idea" }).click();
    await win.getByRole("button", { name: "Explain it simpler" }).click();
    await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_EXPLAIN);
    // The reply on screen is the idea's material read: a question asked beside it is practice.
    await win.getByRole("button", { name: "Practice" }).first().click();
    await expect(win.getByTestId("practice-tag")).toContainText("You read this");
    await win.getByRole("button", { name: "Back to this idea" }).click();
    await win.getByRole("textbox", { name: "Ask anything" }).fill("Why only neighbours?");
    await win.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_ASK);
    await expect(win.getByTestId("tutor-reply")).toContainText("You asked: Why only neighbours?");
  } finally {
    await close();
  }
});

test("the answer to Explain it starts the idea's note", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-tutor-"));
  const model = await fakeSpacesModel(scratch, 10);
  const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seed(h, (s) => ring(s))) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await win.getByRole("button", { name: "Skip", exact: true }).click();
    await win.getByText("Right 1", { exact: true }).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next card" }).click();
    await win.getByText("Right 2", { exact: true }).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next card" }).click();
    await win.getByRole("button", { name: "Explain it", exact: true }).click();
    // The words are the learner's own: no tutor beside the box whose text starts the note.
    await expect(win.getByTestId("tutor")).toHaveCount(0);
    await win.getByRole("textbox", { name: "Your answer" }).fill("Only the keys next to the new node move.");
    await win.keyboard.press("ControlOrMeta+Enter");
    await openNotes(win);
    await win.getByRole("checkbox", { name: "only nearby keys" }).check();
    await win.getByRole("button", { name: "Save my marks" }).click();
    await expect(win.getByTestId("notes-panel")).toContainText("Only the keys next to the new node move.");
  } finally {
    await close();
  }
});

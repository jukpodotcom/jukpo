/** While a question is being answered the notes panel keeps its place and its note is hidden behind a blur until the learner shows it. */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { DAY, open, ring } from "../support/ring";
import { seed } from "../support/seed";
import { shot } from "../support/ui";

/** The ring idea read two days ago, with a note of the learner's own, and the panel left open on this device. */
async function seeded(home: string, options: { read?: boolean } = {}) {
  await seed(home, async (s) => {
    await ring(s, options.read === false ? {} : { readCardsAt: Date.now() - 2 * DAY });
    const spaces = await s.record.spaces();
    const handle = s.record.space(spaces[0]!.id as never);
    const idea = (await handle.state()).areas[0]!.ideas[0]!;
    const note = await handle.startNote({ idea: idea.id });
    await handle.writeNote({ idea: idea.id }, "# Ring\n\nMy words about the ring.", note);
  });
  await writeFile(join(home, "notes.json"), `${JSON.stringify({ format: 1, panelOpen: true, hintSeen: 0, reads: {}, dismissed: {} })}\n`);
}

const panel = (win: Page) => win.getByTestId("notes-panel");
const body = (win: Page) => win.getByTestId("notes-scroll");
const cover = (win: Page) => win.getByTestId("notes-cover");

test("on a question the open panel keeps its width and its picker, and its note is blurred behind a calm cover; Show notes reveals it and makes the answer practice", async () => {
  const { app, close } = await launch({ before: (h) => seeded(h) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await expect(panel(win)).toBeVisible();
    await expect(cover(win)).toHaveCount(0);
    await expect(body(win)).toContainText("My words about the ring.");
    const width = (await panel(win).boundingBox())!.width;

    await win.getByRole("button", { name: "Practice" }).first().click();
    await expect(win.getByTestId("practice-tag")).toHaveCount(0);

    // Still open at the same width; the picker and header are crisp; the note is hidden from the eye and from assistive technology.
    await expect(panel(win)).toBeVisible();
    expect((await panel(win).boundingBox())!.width).toBe(width);
    await expect(cover(win)).toContainText("Notes are hidden while you answer");
    await expect(cover(win)).toContainText("Reading them now would make this answer practice.");
    await expect(body(win)).toHaveAttribute("aria-hidden", "true");
    await expect(body(win)).toHaveCSS("filter", /blur/);
    await expect(win.getByTestId("note-picker")).toBeVisible();
    await expect(win.getByTestId("note-picker")).not.toHaveCSS("filter", /blur/);
    await shot(win, "notes-covered");

    // Showing is the learner's choice: it counts as reading, so the question says it is practice.
    await win.getByRole("button", { name: "Show notes" }).click();
    await expect(cover(win)).toHaveCount(0);
    await expect(body(win)).not.toHaveAttribute("aria-hidden", "true");
    await expect(body(win)).toContainText("My words about the ring.");
    await expect(win.getByTestId("practice-tag")).toContainText("You read this");

    // Revealed for this question; the next one covers the notes again.
    await win.getByText(/^Right \d$/).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await expect(win.getByTestId("practice-note")).toBeVisible();
    await expect(cover(win)).toHaveCount(0);
    await win.getByRole("button", { name: "Next question" }).click();
    await expect(cover(win)).toBeVisible();
    await expect(panel(win)).toBeVisible();
  } finally {
    await close();
  }
});

test("hidden notes are not read: the answer stays cold; and the panel is never closed for the learner", async () => {
  const { app, close } = await launch({ before: (h) => seeded(h) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Practice" }).first().click();
    await expect(cover(win)).toBeVisible();
    await expect(win.getByTestId("practice-tag")).toHaveCount(0);
    await win.getByText(/^Right \d$/).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await expect(win.getByTestId("thats-today")).toBeVisible();
    await expect(panel(win)).toBeVisible();
  } finally {
    await close();
  }
});

test("lesson cards, their taps and the head do not hide the notes; Explain it does", async () => {
  const { app, close } = await launch({ before: (h) => seeded(h, { read: false }) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await expect(cover(win)).toHaveCount(0);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await win.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(win.getByTestId("lesson-card")).toContainText("Card one");
    await expect(panel(win)).toBeVisible();
    await expect(cover(win)).toHaveCount(0);
    await win.getByText("Right 1", { exact: true }).click();
    await expect(cover(win)).toHaveCount(0);
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next card" }).click();
    await win.getByText("Right 2", { exact: true }).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next card" }).click();
    await expect(win.getByTestId("lesson-card")).toContainText("Card three");
    await expect(cover(win)).toHaveCount(0);
    await win.getByRole("button", { name: "Explain it", exact: true }).click();
    await expect(cover(win)).toBeVisible();
    await expect(body(win)).toHaveAttribute("aria-hidden", "true");
  } finally {
    await close();
  }
});

test("the cover is reached and used from the keyboard, and respects reduced motion", async () => {
  const { app, close } = await launch({ before: (h) => seeded(h) });
  try {
    const win = await app.firstWindow();
    await win.emulateMedia({ reducedMotion: "reduce" });
    await open(win);
    await win.getByRole("button", { name: "Practice" }).first().click();
    await expect(cover(win)).toBeVisible();
    // No blur transition when motion is reduced.
    await expect(body(win)).toHaveCSS("transition-property", "none");
    // The hidden note cannot be tabbed into; Show notes can.
    const show = win.getByRole("button", { name: "Show notes" });
    await show.focus();
    await expect(show).toBeFocused();
    await win.keyboard.press("Enter");
    await expect(cover(win)).toHaveCount(0);
    // The focus goes to the picker, so the next Tab starts where the notes do.
    await expect(win.getByTestId("note-picker")).toBeFocused();
    await expect(win.getByTestId("practice-tag")).toContainText("You read this");
  } finally {
    await close();
  }
});

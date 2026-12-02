/**
 * A lesson read as it is written, in the window: the fake model writes card 1 and the start of card 2, then holds the
 * rest until the test lets it go, and holds the questions the same way, so nothing depends on timing. The core decides
 * every step (src/core/study/study.writing.test.ts: each card once whole, the wait in place, no jump when the lesson is
 * kept, the owed checks, Explain it waiting for the questions, leaving and coming back); this is the window drawing
 * each of them.
 */
import { rm } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { BANK_MARKER, LESSON_MARKER } from "../../src/core/teaching";
import { bankReply, lessonReply } from "../../src/core/teaching/fixtures";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { bare } from "../support/ring";
import { seed } from "../support/seed";
import { startWritten } from "../support/slow";
import { scratchDir } from "../support/scratch";

const card = (win: Page) => win.getByTestId("lesson-card");

test(
  "card 1 is read while card 2 is written, " +
    "waited for in place; nothing jumps when " +
    "the lesson is kept; the checks come with " +
    "it, and Explain it " +
    "waits for the questions",
  async () => {
    const scratch = await scratchDir("jukpo-e2e-seamless-");
    const fake = await fakeSpacesModel(scratch);
    const lesson = lessonReply();
    // Card 1 whole and card 2 begun; the rest waits for `release("card2")`. The questions wait for `release("bank")`.
    const cut = lesson.indexOf("Card 2 begins.");
    const config = await fake.claude.config();
    await fake.claude.configure({
      ...config,
      replies: [
        { when: LESSON_MARKER, reply: [lesson.slice(0, cut), lesson.slice(cut)], holdUntil: "card2", holdAt: 1 },
        { when: BANK_MARKER, reply: [bankReply()], holdUntil: "bank" },
        ...(config.replies ?? []),
      ],
    });
    const { app, close } = await launch({
      env: fake.env,
      before: async (h) => (await fake.choose(h), await seed(h, bare)),
    });
    try {
      const win = await app.firstWindow();
      await startWritten(win);
      // Card 1 comes in the card's own look, whole, with the writing still going on above it.
      await expect(card(win)).toHaveAttribute("data-state", "draft");
      await expect(card(win)).toContainText("Card 1 begins.");
      await expect(card(win)).toHaveAttribute("aria-label", /^Lesson · 1 of about \d$/);
      await expect(win.getByTestId("writing-status")).toContainText("Writing the lesson");
      // Card 2 is still being written: said in its place.
      await win.getByRole("button", { name: "Next card" }).click();
      await expect(win.getByTestId("lesson-next")).toContainText("Card 2 is being written");
      // Leaving and coming back goes on where the learner was.
      await win.getByRole("button", { name: "Back to this idea" }).click();
      await win.getByRole("button", { name: "Continue the lesson" }).click();
      await expect(win.getByTestId("lesson-next")).toContainText("Card 2 is being written");
      // The rest comes: card 2 appears in place, and the lesson is kept under the learner: still card 2, now the kept
      // one. No "ready" screen, no Start again; the line says the questions are coming.
      await fake.claude.release("card2");
      await expect(card(win)).toHaveAttribute("aria-label", "Lesson · 2 of 3");
      await expect(card(win)).not.toHaveAttribute("data-state", "draft");
      await expect(card(win)).toContainText("Card 2 begins.");
      await expect(win.getByTestId("writing-status")).toContainText("Lesson complete");
      await expect(win.getByRole("button", { name: "Start the lesson" })).toHaveCount(0);
      // The checks of the cards read come at the next Next (the button says so), each card tucked away, with the
      // questions still held.
      await win.getByRole("button", { name: "On to the quick checks" }).click();
      await expect(card(win)).toHaveAttribute("data-state", "owed");
      await expect(win.getByTestId("owed-card")).toBeVisible();
      await win.getByText("Right answer 1", { exact: true }).click();
      await win.getByRole("button", { name: "Next check" }).click();
      await win.getByText("Right answer 2", { exact: true }).click();
      await win.getByRole("button", { name: "Next card" }).click();
      // Card 3, read now that the lesson is kept, with its check under it.
      await expect(card(win)).toHaveAttribute("aria-label", "Lesson · 3 of 3");
      await win.getByText("Right answer 3", { exact: true }).click();
      await win.getByRole("button", { name: "Explain it" }).click();
      // Explain it asks the whole-idea question the questions bring: the wait says so, and Explain it, in words for the
      // kind of idea, replaces it when they come.
      const waiting = win.getByTestId("questions-waiting");
      await expect(waiting).toContainText("Getting your questions ready");
      await expect(waiting.getByRole("button", { name: "Back to Space" })).toBeVisible();
      await fake.claude.release("bank");
      await expect(win.getByTestId("explain")).toContainText("in your own words");
      await expect(waiting).toHaveCount(0);
    } finally {
      await close();
      await rm(scratch, { recursive: true, force: true });
    }
  },
);

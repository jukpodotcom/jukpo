/**
 * A fake model that writes a lesson slowly, in many small pieces, and its questions after a long pause: for reading a
 * lesson as it is written (the screens). `redo`: its first reply is refused for how it is set out (card 1 has no
 * heading), so the lesson kept reads differently from what was read. Also how a test starts the lesson it writes
 * (`startWritten`), and reaches its first kept card (`toKeptCard`).
 */
import { expect, type Page } from "@playwright/test";
import { BANK_MARKER, LESSON_MARKER } from "../../src/core/teaching";
import { bankReply, cardText, lessonReply, sentenceOf } from "../../src/core/teaching/fixtures";
import { fakeSpacesModel, pieces } from "./fakes";
import { open } from "./ring";

export async function slowModel(scratch: string, options: { pieceMs?: number; bankMs?: number; redo?: boolean } = {}) {
  const fake = await fakeSpacesModel(scratch);
  const config = await fake.claude.config();
  const first = options.redo
    ? lessonReply({
        cards: JSON.parse(lessonReply()).cards.map((c: { text: string }, i: number) =>
          i === 0 ? { ...c, text: `Card 1 begins. ${sentenceOf(1)} It ends.` } : { ...c, text: cardText(i + 1) },
        ),
      })
    : lessonReply();
  const slow = [
    // The second try is asked with what to fix: it answers at once, set out properly.
    ...(options.redo ? [{ when: "not set out for reading", reply: [lessonReply()] }] : []),
    { when: LESSON_MARKER, reply: pieces(first, 40), pieceDelayMs: options.pieceMs ?? 250 },
    { when: BANK_MARKER, reply: pieces(bankReply(), 2), pieceDelayMs: options.bankMs ?? 6000 },
  ];
  await fake.claude.configure({ ...config, replies: [...slow, ...(config.replies ?? [])] });
  return fake;
}

/**
 * Starts the lesson of the idea with no lesson (`bare`'s Vnodes) and skips its opening problem as soon as it can,
 * waiting up to `timeout` for it.
 */
export async function startWritten(win: Page, timeout = 60_000) {
  await open(win, "Vnodes");
  await win.getByRole("button", { name: "Start the lesson" }).click();
  await expect(win.getByTestId("opener")).toBeVisible({ timeout });
  await win.getByRole("button", { name: "Skip", exact: true }).click();
}

/**
 * Starts the written lesson and waits, up to `timeout` for each, for the card on screen to become the kept one in place
 * (it is read as it is written).
 */
export async function toKeptCard(win: Page, timeout: number) {
  await startWritten(win, timeout);
  await expect(win.locator('[data-testid="lesson-card"]:not([data-state="draft"])')).toBeVisible({ timeout });
}

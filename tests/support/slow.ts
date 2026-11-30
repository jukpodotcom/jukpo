/**
 * A fake model that writes a lesson slowly, in many small pieces, and its questions after a long pause: for reading
 * a lesson as it is written (the screens). `redo`: its first reply is refused for how it is set out (card 1 has no heading), so
 * the lesson kept reads differently from what was read. Also how a test starts the lesson it writes (`startWritten`).
 */
import { expect, type Page } from "@playwright/test";
import { BANK_MARKER, LESSON_MARKER } from "../../src/core/teaching";
import { bankReply, cardText, lessonReply, sentenceOf } from "../../src/core/teaching/fixtures";
import { fakeSpacesModel } from "./fakes";
import { open } from "./ring";

const pieces = (text: string, n: number) => Array.from({ length: n }, (_, i) => text.slice(Math.floor((text.length * i) / n), Math.floor((text.length * (i + 1)) / n)));

export async function slowModel(scratch: string, options: { pieceMs?: number; bankMs?: number; redo?: boolean } = {}) {
  const fake = await fakeSpacesModel(scratch);
  const config = await fake.claude.config();
  const first = options.redo ? lessonReply({ cards: JSON.parse(lessonReply()).cards.map((c: { text: string }, i: number) => (i === 0 ? { ...c, text: `Card 1 begins. ${sentenceOf(1)} It ends.` } : { ...c, text: cardText(i + 1) })) }) : lessonReply();
  const slow = [
    // The second try is asked with what to fix: it answers at once, set out properly.
    ...(options.redo ? [{ when: "not set out for reading", reply: [lessonReply()] }] : []),
    { when: LESSON_MARKER, reply: pieces(first, 40), pieceDelayMs: options.pieceMs ?? 250 },
    { when: BANK_MARKER, reply: pieces(bankReply(), 2), pieceDelayMs: options.bankMs ?? 6000 },
  ];
  await fake.claude.configure({ ...config, replies: [...slow, ...(config.replies ?? [])] });
  return fake;
}

/** Starts the lesson of the idea with no lesson (`bare`'s Vnodes) and skips its opening problem as soon as it can. */
export async function startWritten(win: Page) {
  await open(win, "Vnodes");
  await win.getByRole("button", { name: "Start the lesson" }).click();
  await expect(win.getByTestId("opener")).toBeVisible({ timeout: 60_000 });
  await win.getByRole("button", { name: "Skip", exact: true }).click();
}

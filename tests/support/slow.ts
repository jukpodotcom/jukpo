/**
 * A fake model that writes a lesson slowly, in many small pieces, and its questions after a long pause: for reading
 * a lesson as it is written (the e2e tests and the screens). `refillMs`: the bank is the small first one, and the rest of it,
 * written when practice runs low or the learner asks for more, is slow. `redo`: its first reply is refused for how it is set
 * out (card 1 has no heading), so the lesson kept reads differently from what was read.
 */
import { expect, type Page } from "@playwright/test";
import { BANK_MARKER, LESSON_MARKER, REFILL_MARKER } from "../../src/core/teaching";
import { bankReply, cardText, firstBankReply, lessonReply, refillReply, sentenceOf } from "../../src/core/teaching/fixtures";
import { fakeSpacesModel } from "./fakes";
import { open } from "./ring";

const pieces = (text: string, n: number) => Array.from({ length: n }, (_, i) => text.slice(Math.floor((text.length * i) / n), Math.floor((text.length * (i + 1)) / n)));

export async function slowModel(scratch: string, options: { pieceMs?: number; bankMs?: number; redo?: boolean; /** The bank is a first bank (what the prompt asks for), and each refill takes this long, in two pieces. */ refillMs?: number } = {}) {
  const fake = await fakeSpacesModel(scratch, 10);
  const config = await fake.claude.config();
  const first = options.redo ? lessonReply({ cards: JSON.parse(lessonReply()).cards.map((c: { text: string }, i: number) => (i === 0 ? { ...c, text: `Card 1 begins. ${sentenceOf(1)} It ends.` } : { ...c, text: cardText(i + 1) })) }) : lessonReply();
  const slow = [
    // The second try is asked with what to fix: it answers at once, set out properly.
    ...(options.redo ? [{ when: "not set out for reading", reply: [lessonReply()] }] : []),
    { when: LESSON_MARKER, reply: pieces(first, 40), pieceDelayMs: options.pieceMs ?? 250 },
    { when: BANK_MARKER, reply: pieces(options.refillMs !== undefined ? firstBankReply() : bankReply(), 2), pieceDelayMs: options.bankMs ?? 6000 },
    ...(options.refillMs !== undefined ? [{ when: REFILL_MARKER, reply: pieces(refillReply(1, 4, true), 2), pieceDelayMs: options.refillMs / 2 }] : []),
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

/**
 * After `startWritten`: reads the lesson and answers its quick checks, to Explain it, the same way however slow the machine.
 * The learner stays on card 1 until the lesson is kept and its first bank written, and goes on only then: a Next pressed in the
 * moment the lesson is kept does nothing, and once it is kept the check owed by a card read while it was written comes first.
 */
export async function readWritten(win: Page) {
  await expect(win.getByTestId("lesson-card")).toContainText("Card 1 begins.", { timeout: 60_000 });
  await expect(win.getByTestId("writing-status")).toHaveCount(0, { timeout: 60_000 });
  await win.getByRole("button", { name: "On to the quick checks" }).click();
  for (const n of [1, 2, 3]) {
    await win.getByText(`Right answer ${n}`, { exact: true }).click();
    await win.getByRole("button", { name: n < 3 ? "Next card" : "Explain it" }).click();
  }
}

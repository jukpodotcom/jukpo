/**
 * The tutor panel on the idea page: its reply as it arrives (a caret after the last block while it is written, each
 * new block fading in, Copy once it is done) and its ask box (Enter asks, Shift+Enter is a new line, the box grows
 * to six lines, and Enter while an input method is composing is the method's, not a question).
 */
import { expect, test, type ElectronApplication } from "@playwright/test";
import { EXPLAIN_MARKER } from "../../src/core/tutor";
import { TUTOR_ASK } from "../support/canned/tutor";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { DAY, open, ring } from "../support/ring";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";

/** The slow reply to Explain it simpler: two blocks, written in pieces, long enough to be seen as it arrives. */
const SLOW = ["Think of a ring ", "of lockers.\n\n", "A new key goes ", "in the nearest ", "free one."];
const SLOW_TEXT = SLOW.join("");

/** The fake model, its Explain reply written slowly (`pieceMs` between pieces). */
async function slowTutor(scratch: string, pieceMs: number) {
  const model = await fakeSpacesModel(scratch);
  const config = await model.claude.config();
  await model.claude.configure({
    ...config,
    replies: [{ when: EXPLAIN_MARKER, reply: SLOW, pieceDelayMs: pieceMs }, ...(config.replies ?? [])],
  });
  return model;
}

const clipboard = (app: ElectronApplication) => app.evaluate(({ clipboard }) => clipboard.readText());

test(
  "the reply arrives " +
    "with a caret " +
    "after its last block, each " +
    "block fading in; done, the " +
    "caret goes and Copy copies it",
  async () => {
    const scratch = await scratchDir("jukpo-e2e-tutor-");
    const model = await slowTutor(scratch, 1500);
    const { app, close } = await launch({
      env: model.env,
      before: async (h) => (
        await model.choose(h),
        await seed(h, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY }))
      ),
    });
    try {
      const win = await app.firstWindow();
      await open(win);
      await app.evaluate(({ clipboard }) => clipboard.writeText("before"));
      await win.getByRole("button", { name: "Ask about this idea" }).click();
      await win.getByRole("button", { name: "Explain it simpler" }).click();
      const reply = win.getByTestId("tutor-reply");
      const text = win.getByTestId("tutor-reply-text");

      // While it is written: the work mark and Stop, the caret after the last block (drawn, never text), no Copy yet.
      await expect(text).toContainText("Think of a ring");
      await expect(text).toHaveAttribute("data-streaming");
      await expect(reply.getByRole("status").filter({ hasText: "Writing…" }).getByTestId("work-mark")).toBeAttached();
      await expect(reply.getByRole("button", { name: "Stop" })).toBeVisible();
      await expect(reply.getByRole("button", { name: "Copy" })).toHaveCount(0);
      const caret = () =>
        text.evaluate((el) => {
          const last = el.firstElementChild!.lastElementChild!;
          const after = getComputedStyle(last, "::after");
          return { content: after.content, width: after.width };
        });
      expect(await caret()).toEqual({ content: '""', width: "2px" });
      // The second block comes in its own paragraph, and fades in over 150 ms as it is first drawn.
      await expect(text.locator("p")).toHaveCount(2, { timeout: 10_000 });
      await expect(text.locator("p").last()).toHaveCSS("transition-duration", "0.15s");
      await expect(text.locator("p").last()).toHaveCSS("transition-property", "opacity");
      expect(await text.innerText()).not.toContain("|");

      // Done: the caret and the work mark go, and Copy puts the reply on the clipboard, saying so for a moment.
      await expect(text).not.toHaveAttribute("data-streaming", { timeout: 10_000 });
      await expect(reply.getByText("Writing…")).toHaveCount(0);
      expect((await caret()).content).toBe("none");
      await reply.getByRole("button", { name: "Copy" }).click();
      await expect.poll(() => clipboard(app)).toBe(SLOW_TEXT);
      await expect(reply.getByRole("status")).toHaveText("Copied");
      await expect(reply.getByRole("status")).toHaveText("", { timeout: 4000 });
    } finally {
      await close();
    }
  },
);

test(
  "the ask box: Enter " +
    "asks, Shift+Enter " +
    "is a new line, the box grows " +
    "to six lines, and Enter while " +
    "composing is the input method's",
  async () => {
    const scratch = await scratchDir("jukpo-e2e-tutor-");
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
      await open(win);
      await win.getByRole("button", { name: "Ask about this idea" }).click();
      const box = win.getByRole("textbox", { name: "Ask anything" });
      await expect(box).toBeFocused();
      const send = win.getByRole("button", { name: "Ask", exact: true });
      await expect(send).toBeDisabled();

      // Shift+Enter: a new line, nothing asked; the box grows with its lines, up to six, and scrolls after.
      const one = (await box.boundingBox())!.height;
      await win.keyboard.type("Why only");
      await win.keyboard.press("Shift+Enter");
      await win.keyboard.type("the neighbours?");
      await expect(box).toHaveValue("Why only\nthe neighbours?");
      await expect(win.getByTestId("tutor-reply")).toHaveCount(0);
      await expect.poll(async () => (await box.boundingBox())!.height).toBeGreaterThan(one);
      for (let i = 0; i < 8; i++) await win.keyboard.press("Shift+Enter");
      const tall = (await box.boundingBox())!.height;
      await win.keyboard.press("Shift+Enter");
      expect((await box.boundingBox())!.height).toBe(tall);
      expect(await box.evaluate((el) => getComputedStyle(el).overflowY)).toBe("auto");
      await box.fill("Why only the neighbours?");
      await expect.poll(async () => (await box.boundingBox())!.height).toBe(one);

      // Enter while an input method is composing finishes the word, and asks nothing.
      await box.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
      await expect(box).toHaveValue("Why only the neighbours?");
      await expect(win.getByTestId("tutor-reply")).toHaveCount(0);

      // Enter asks: the box empties and the reply comes.
      await expect(send).toBeEnabled();
      await win.keyboard.press("Enter");
      await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_ASK);
      await expect(win.getByTestId("tutor-reply")).toContainText("You asked: Why only the neighbours?");
      await expect(box).toHaveValue("");
    } finally {
      await close();
    }
  },
);

/** A Space with back-dated evidence shows Learned, Holding · worth revisiting, Next and New in its areas list. */
import { expect, test } from "@playwright/test";
import type { Grade, Mark } from "../../src/core/types";
import { launch } from "./launch";
import { seed } from "./seed";
import { shot, windowUp } from "./ui";

const DAY = 86_400_000;
const MODEL = { provider: "openai", model: "m" } as const;
const code = (kp: string, mark: Mark): Grade => ({ by: { kind: "code" }, points: { [kp]: { mark } } });
const typed = (kp: string, mark: Mark): Grade[] => [
  { by: { kind: "learner" }, points: { [kp]: { mark } } },
  { by: { kind: "model", ...MODEL }, points: { [kp]: { mark, quote: "my own words" } } },
];

test("the areas list shows each idea's level, and what is worth revisiting", async () => {
  const { app, close } = await launch({
    before: (home) =>
      seed(home, async (s) => {
        const now = Date.now();
        const id = await s.space("Optics", { Light: ["Refraction", "Reflection", "Lenses", "Prisms"] }, now - 400 * DAY);
        const handle = s.record.space(id as never);
        const ideas = (await handle.state()).areas[0]!.ideas;
        const [refraction, reflection] = [ideas[0]!, ideas[1]!];
        let n = 0;
        const give = async (idea: typeof refraction, at: number, form: "tap" | "typed", question?: string) => {
          s.clock.now = at;
          const kp = idea.keyPoints[0]!.id;
          await handle.recordAttempt({
            idea: idea.id, keyPoints: [kp], question: (question ?? `q_00000000${String(++n).padStart(4, "0")}`) as never, prompt: "p", form,
            answer: form === "tap" ? { options: ["o_000000000001"] as never } : { text: "here are my own words" }, counts: "cold", via: "sitting",
            grades: form === "tap" ? [code(kp, "gotIt")] : typed(kp, "gotIt"),
          });
        };
        // Reflection: Learned long ago, held after its 14-day gap and a transfer case, and not seen for far more than twice its gap.
        s.clock.now = now - 300 * DAY;
        await handle.set(reflection.id, { opened: true });
        const t0 = now - 300 * DAY;
        await give(reflection, t0, "typed");
        await give(reflection, t0 + 2 * DAY, "tap");
        await give(reflection, t0 + 4 * DAY, "tap");
        s.clock.now = t0 + 17 * DAY;
        const transfer = await handle.addQuestion({ keyPoints: [reflection.keyPoints[0]!.id], type: "transfer", form: "typed", prompt: "p", reference: "r", taughtBy: { sentence: "s" } }, MODEL);
        await give(reflection, t0 + 18 * DAY, "typed", transfer);
        // Refraction: Learned this week.
        s.clock.now = now - 6 * DAY;
        await handle.set(refraction.id, { opened: true });
        await give(refraction, now - 6 * DAY, "typed");
        await give(refraction, now - 4 * DAY, "tap");
        await give(refraction, now - 2 * DAY, "tap");
      }),
  });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await win.locator('[data-recent="Optics"]').click();
    const row = (title: string) => win.locator("[data-idea-chip]", { has: win.getByText(title, { exact: true }) });
    await expect(row("Refraction")).toContainText("Learned");
    await expect(row("Refraction")).not.toContainText("Worth revisiting");
    await expect(row("Reflection")).toContainText("Holding");
    await expect(row("Reflection")).toContainText("Worth revisiting");
    await expect(row("Reflection")).toContainText("Remembered for");
    await expect(row("Lenses")).toContainText("Next");
    await expect(row("Prisms")).toContainText("New");
    await shot(win, "levels-areas");
  } finally {
    await close();
  }
});

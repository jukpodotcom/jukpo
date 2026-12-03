/**
 * A Space with back-dated evidence shows Learned, Holding · worth revisiting, Next and New (by its mark, and to a
 * screen reader) in its areas list.
 */
import { expect, test } from "@playwright/test";
import type { Grade, Mark } from "../../src/core/types";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { shot, windowUp } from "../support/ui";

const DAY = 86_400_000;
const MODEL = { provider: "openai", model: "m" } as const;
const code = (kp: string, mark: Mark): Grade => ({ by: { kind: "code" }, points: { [kp]: { mark } } });
const typed = (kp: string, mark: Mark): Grade[] => [
  { by: { kind: "learner" }, points: { [kp]: { mark } } },
  { by: { kind: "model", ...MODEL }, points: { [kp]: { mark, quote: "my own words" } } },
];

test("the areas list and the graph show each idea's level, and what is worth revisiting", async () => {
  const { app, close } = await launch({
    before: (home) =>
      seed(home, async (s) => {
        const now = Date.now();
        const id = await s.space(
          "Optics",
          { Light: ["Refraction", "Reflection", "Lenses", "Prisms"] },
          now - 400 * DAY,
        );
        const handle = s.record.space(id as never);
        const ideas = (await handle.state()).areas[0]!.ideas;
        const [refraction, reflection] = [ideas[0]!, ideas[1]!];
        let n = 0;
        const give = async (idea: typeof refraction, at: number, form: "tap" | "typed", question?: string) => {
          s.clock.now = at;
          const kp = idea.keyPoints[0]!.id;
          await handle.evidence.recordAttempt({
            idea: idea.id,
            keyPoints: [kp],
            question: (question ?? `q_00000000${String(++n).padStart(4, "0")}`) as never,
            prompt: "p",
            form,
            answer: form === "tap" ? { options: ["o_000000000001"] as never } : { text: "here are my own words" },
            counts: "cold",
            via: "sitting",
            grades: form === "tap" ? [code(kp, "gotIt")] : typed(kp, "gotIt"),
          });
        };
        // Reflection: Learned long ago, held after its 14-day gap and a transfer case, and not seen for far more than
        // twice its gap.
        s.clock.now = now - 300 * DAY;
        await handle.outline.set(reflection.id, { opened: true });
        const t0 = now - 300 * DAY;
        await give(reflection, t0, "typed");
        await give(reflection, t0 + 2 * DAY, "tap");
        await give(reflection, t0 + 4 * DAY, "tap");
        s.clock.now = t0 + 17 * DAY;
        const transfer = await handle.teaching.addQuestion(
          {
            keyPoints: [reflection.keyPoints[0]!.id],
            asks: "transfer",
            form: "typed",
            prompt: "p",
            reference: "r",
            taughtBy: { sentence: "s" },
          },
          MODEL,
        );
        await give(reflection, t0 + 18 * DAY, "typed", transfer);
        // Refraction: Learned this week.
        s.clock.now = now - 6 * DAY;
        await handle.outline.set(refraction.id, { opened: true });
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
    // New, the default, is not written on the row: its mark shows it, and so does what a screen reader hears.
    await expect(row("Prisms")).not.toContainText("New");
    await expect(row("Prisms")).toHaveAttribute("aria-description", "New");
    await shot(win, "levels-areas");
    // The graph draws the same marks.
    await win.getByRole("button", { name: "Open the graph" }).click();
    const graph = win.getByRole("group", { name: "Graph of Optics" });
    await expect(graph.locator('[data-level="learned"]')).toHaveCount(1);
    await expect(graph.locator('[data-level="holding"][data-worth="true"]')).toHaveCount(1);
    await expect(graph.locator('[data-level="new"]')).toHaveCount(2);
  } finally {
    await close();
  }
});

/**
 * The idea head in three states, both themes, into test-results/ux-seamless/head-<stage>-<state>-<graphite|paper>.png
 * (`UX_STAGE` names the stage, "after" by default, so the same shots can be taken of an earlier build): a New idea,
 * one Learning with practice ready, and one Learned.
 */
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type { Grade, Mark } from "../../src/core/types";
import { launch } from "../support/launch";
import { DAY, open, ring } from "../support/ring";
import { seed, type Seeder } from "../support/seed";

const STAGE = process.env["UX_STAGE"] ?? "after";
const MODEL = { provider: "openai", model: "m" } as const;
const THEMES = [["dark", "graphite"], ["light", "paper"]] as const;

async function scaled(app: ElectronApplication, win: Page) {
  await win.setViewportSize({ width: 1440, height: 900 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(1.165));
}

/** Ring, opened a week ago and answered on three days since, a typed answer among them confirmed by the model: Learned. */
async function learned(s: Seeder) {
  const now = Date.now();
  await ring(s, { ageDays: 20, readCardsAt: now - 7 * DAY });
  const handle = s.record.space((await s.record.spaces())[0]!.id as never);
  const idea = (await handle.state()).areas[0]!.ideas[0]!;
  const kp = idea.keyPoints[0]!.id;
  const mark: Mark = "gotIt";
  const typed: Grade[] = [{ by: { kind: "learner" }, points: { [kp]: { mark } } }, { by: { kind: "model", ...MODEL }, points: { [kp]: { mark, quote: "my own words" } } }];
  let n = 0;
  const give = async (days: number, form: "tap" | "typed") => {
    s.clock.now = now - days * DAY;
    await handle.recordAttempt({ idea: idea.id, keyPoints: [kp], question: `q_00000000${String(++n).padStart(4, "0")}` as never, prompt: "p", form, answer: form === "tap" ? { options: ["o_000000000001"] as never } : { text: "here are my own words" }, counts: "cold", via: "sitting", grades: form === "tap" ? [{ by: { kind: "code" }, points: { [kp]: { mark } } }] : typed });
  };
  s.clock.now = now - 7 * DAY;
  await handle.set(idea.id, { opened: true });
  await give(6, "typed");
  await give(4, "tap");
  await give(2, "tap");
}

const STATES: [string, (s: Seeder) => Promise<void>][] = [
  ["new", (s) => ring(s)],
  ["learning-practice-ready", (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY })],
  ["learned", learned],
];

for (const [state, seeder] of STATES)
  test(`the head of an idea, ${state}`, async () => {
    const { app, close } = await launch({ before: (home) => seed(home, seeder) });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      for (const [scheme, theme] of THEMES) {
        await win.emulateMedia({ colorScheme: scheme });
        if (theme === "graphite") await open(win);
        await expect(win.getByTestId("idea-head")).toBeVisible();
        await win.mouse.move(1400, 880);
        await win.evaluate(async () => {
          (document.activeElement as HTMLElement | null)?.blur();
          await document.fonts.ready;
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        });
        await win.screenshot({ path: `test-results/ux-seamless/head-${STAGE}-${state}-${theme}.png` });
      }
    } finally {
      await close();
    }
  });

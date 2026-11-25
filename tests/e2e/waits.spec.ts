/**
 * The learner's waits on a first lesson, measured with the fake model (a lesson streamed over about ten seconds, then
 * a bank that takes twelve): from Start the lesson to the first card on screen, and to the first question the learner
 * can answer (card 1's quick check). The quick checks come with the lesson, so the first question does not wait for
 * the bank: when it is there, the device's call log has the lesson's call and not yet the bank's.
 */
import { rm } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Port } from "../../src/core/port";
import { launch } from "../support/launch";
import { bare, open } from "../support/ring";
import { seed } from "../support/seed";
import { slowModel } from "../support/slow";
import { scratchDir } from "../support/scratch";

declare global {
  interface Window {
    jukpo: Port;
  }
}

test.describe.configure({ timeout: 120_000 });

test("the first card and the first question come before the bank is written", async () => {
  const scratch = await scratchDir("jukpo-e2e-waits-");
  const fake = await slowModel(scratch);
  const { app, close } = await launch({ env: fake.env, before: async (h) => (await fake.choose(h), await seed(h, bare)) });
  try {
    const win = await app.firstWindow();
    await open(win, "Vnodes");
    const began = Date.now();
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await expect(win.getByTestId("opener")).toBeVisible({ timeout: 60_000 });
    await win.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(win.getByTestId("lesson-card")).toContainText("Card 1 begins.", { timeout: 60_000 });
    const firstCard = Date.now() - began;
    // Card 1 stays on screen; its quick check is offered at the next Next once it can be answered.
    await expect(win.getByRole("button", { name: "On to the quick checks" })).toBeVisible({ timeout: 60_000 });
    const firstQuestion = Date.now() - began;
    const log = (await win.evaluate(() => window.jukpo.device.readText("model-calls.log"))) ?? "";
    test.info().annotations.push({ type: "waits", description: `first card ${(firstCard / 1000).toFixed(1)} s, first question ${(firstQuestion / 1000).toFixed(1)} s` });
    console.info(`waits: first card ${(firstCard / 1000).toFixed(1)} s, first question ${(firstQuestion / 1000).toFixed(1)} s`);
    expect(log).toContain("task=idea.lesson ");
    expect(log).not.toContain("task=idea.bank ");
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

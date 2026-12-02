/**
 * The model's thinking, the window's part: a quiet button by the lesson's wait shows the thoughts the main process
 * passes on, the open panel is kept in the device folder, the questions written behind the lesson show none, and the
 * setting is in Settings › Model. That thoughts are plain text is ThinkingNotes.test.ts's; that none are passed on when
 * the setting is off, or for a task that may not show them, is the adapter's (src/desktop/models/adapter.test.ts).
 */
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { bare, open } from "../support/ring";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";

const THOUGHT = "Weighing the opener against the <b>cards</b> before I write.";

test(
  "the lesson wait has a " +
    "quiet button; pressing " +
    "it shows the thinking, and the choice " +
    "is kept; the questions behind it never show " +
    "any; the setting is in Settings › Model",
  async () => {
    const scratch = await scratchDir("jukpo-e2e-thinking-");
    // Every lesson reply thinks a moment, then is held before its first piece until the test has seen the wait: no
    // timing is relied on.
    const model = await fakeSpacesModel(scratch, 0, 300, THOUGHT);
    const config = await model.claude.config();
    await model.claude.configure({
      ...config,
      replies: (config.replies ?? []).map((r) =>
        r.when.startsWith("Kind: ") ? { ...r, holdUntil: "lesson", holdAt: 0 } : r,
      ),
    });
    const launched = await launch({
      env: model.env,
      before: async (h) => (await model.choose(h), await seed(h, bare)),
    });
    try {
      const win = await launched.app.firstWindow();
      await open(win, "Vnodes");
      await win.getByRole("button", { name: "Start the lesson" }).click();
      const writing = win.getByTestId("lesson-writing");
      const toggle = writing.getByTestId("thinking-toggle");
      await expect(toggle).toHaveText("Show thinking");
      const panel = writing.getByTestId("thinking-panel");
      await expect(panel).toBeHidden();
      await toggle.click();
      await expect(panel).toBeVisible();
      await expect(panel).toContainText(THOUGHT);
      await expect(toggle).toHaveText("Hide thinking");
      // Kept per device, in the device folder.
      await expect
        .poll(
          async () =>
            JSON.parse(await readFile(join(launched.home, "appearance.json"), "utf8").catch(() => "{}")).thinkingOpen,
        )
        .toBe(true);

      // The lesson is written and read on; the questions are written behind it by the same model, which thinks again,
      // and none of that is shown.
      await model.claude.release("lesson");
      await expect(win.getByTestId("opener")).toBeVisible({ timeout: 30_000 });
      await expect(win.getByTestId("thinking-toggle")).toHaveCount(0);
      await expect(win.getByTestId("thinking-panel")).toHaveCount(0);

      await win.getByRole("button", { name: "Settings", exact: true }).click();
      await win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Model" }).click();
      const on = win.getByRole("switch", { name: "Show the model’s thinking" });
      await expect(on).toBeChecked();
      await on.click();
      await expect(on).not.toBeChecked();
      await expect
        .poll(async () => JSON.parse(await readFile(join(launched.home, "settings.json"), "utf8")).models.showThinking)
        .toBe(false);
    } finally {
      await launched.close();
      await rm(scratch, { recursive: true, force: true });
    }
  },
);

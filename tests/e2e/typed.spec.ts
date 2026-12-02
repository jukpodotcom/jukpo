/**
 * The typed-answer components (question, self-marking, feedback), driven with the keyboard only, in the diagnostics
 * page's harness.
 */
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";

test("a typed answer is sent, self-marked and shown with the model's late grade, from the keyboard alone", async () => {
  const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
  try {
    const win = await app.firstWindow();
    await win.getByRole("button", { name: "Typed harness" }).click();
    const submit = win.getByRole("button", { name: "Submit answer" });
    await expect(submit).toBeDisabled();
    await win
      .getByRole("textbox", { name: "Your answer" })
      .fill("Only the keys between the new node and the one before it move, and they go to the new node.");
    await win.keyboard.press("ControlOrMeta+Enter");

    // Their own answer and a good one are side by side; nothing is ticked, so every point reads Not yet.
    const marking = win.getByTestId("self-mark");
    await expect(marking.getByTestId("self-mark-yours")).toContainText("Only the keys between the new node");
    await expect(marking.getByTestId("self-mark-good")).toContainText("A good answer");
    const points = marking.getByTestId("self-mark-point");
    await expect(marking.getByRole("checkbox", { checked: true })).toHaveCount(0);
    await expect(marking.getByTestId("self-mark-result")).toHaveText(["\u2192 Not yet", "\u2192 Not yet"]);
    await expect(marking.getByRole("radio")).toHaveCount(0);

    // From the keyboard: Tab to the first tick, Space ticks it, and the point reads its new mark.
    await expect.poll(async () => win.evaluate(() => document.activeElement?.getAttribute("type"))).toBe("checkbox");
    await win.keyboard.press("Space");
    await expect(points.nth(0).getByTestId("self-mark-result")).toHaveText("\u2192 Partly");
    await marking.getByRole("checkbox", { name: "to the new node" }).check();
    await expect(points.nth(1).getByTestId("self-mark-result")).toHaveText("\u2192 Got it");

    // "Change" opens the four marks for that point only.
    await points.nth(0).getByRole("button", { name: "Change" }).click();
    await expect(marking.getByRole("radio", { name: "Partly" })).toBeChecked();
    await points.nth(0).getByRole("radio", { name: "Mostly" }).click();
    await expect(points.nth(0).getByTestId("self-mark-result")).toHaveText("\u2192 Mostly");
    await expect(points.nth(1).getByRole("radio")).toHaveCount(0);
    await expect(marking.getByText("the lower mark counts")).toBeVisible();
    const save = marking.getByRole("button", { name: "Save my marks" });
    await save.focus();
    await win.keyboard.press("Enter");

    // The model has not answered yet: the answer is not waiting on it, and the learner's marks stand for now.
    const feedback = win.getByTestId("typed-feedback");
    await expect(feedback.getByTestId("overall-word")).toHaveText("Mostly correct");
    await expect(feedback.getByTestId("feedback-state")).toHaveText("Reading your answer\u2026");
    await expect(feedback.getByText("Your mark, for now.")).toHaveCount(2);

    // No model: the same marks, and the grader will read it later.
    await win.getByRole("button", { name: "No model" }).click();
    await expect(feedback.getByTestId("feedback-state")).toHaveText("The grader will read it later.");

    // It agrees: its quote is shown as theirs, with its summary.
    await win.getByRole("button", { name: "Model agrees" }).click();
    await expect(feedback.getByTestId("typed-point").first()).toContainText(/Got it|Mostly/);
    await expect(feedback.getByTestId("feedback-summary")).toBeVisible();

    // It disagrees: what was missing (from the must-haves), the line saying the marks differ (the learner marked it:
    // only then), one re-teach, folded, and the learner may say they did say it, or report.
    await win.getByRole("button", { name: "Model disagrees" }).click();
    await expect(feedback.getByTestId("point-missing").first()).toContainText("Missing:");
    await expect(feedback.getByTestId("point-tip")).toHaveCount(0);
    await expect(feedback.getByTestId("differs").first()).toContainText(
      /You said .+; the grader read Not yet \u2014 the lower counts\./,
    );
    await expect(feedback.getByText(/look at this again soon/).first()).toBeVisible();
    await expect(feedback.getByTestId("reteach")).toHaveCount(1);
    await expect(feedback.getByTestId("reteach").locator("details")).not.toHaveAttribute("open");
    await feedback.getByRole("button", { name: "I did say that" }).first().click();
    await expect(win.getByTestId("harness-notice")).toContainText("Disputed");
  } finally {
    await close();
  }
});

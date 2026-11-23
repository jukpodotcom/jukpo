/**
 * Model-written text drawn richly: a lesson written by the fake model with a table, maths and a
 * Mermaid flowchart is shown as such; a diagram that cannot be drawn shows its source and the card
 * goes on; nothing a model writes (HTML, links, images, diagram handlers) acts. The pictures of the
 * same cards are the screens' (tests/screens/rich.spec.ts).
 */
import { expect, test } from "@playwright/test";
import { FLOW, run } from "./rich";

test("a lesson with a table, maths, code and a flowchart is drawn as such, in both themes, and nothing a model wrote acts", async () => {
  await run(FLOW, async (win) => {
    const text = win.getByTestId("card-text");
    await expect(text.locator("table")).toBeVisible();
    await expect(text.locator("tbody tr")).toHaveCount(2);
    await expect(text.getByTestId("math").first().locator(".katex")).toBeVisible();
    await expect(text.getByTestId("math-block").locator(".katex-display")).toBeVisible();
    await expect(text.getByTestId("diagram").locator("svg")).toBeVisible({ timeout: 15_000 });
    await expect(text.getByTestId("diagram")).toContainText("Chlorophyll");
    await expect(text.getByTestId("code-block").locator('[class^="tok-"]').first()).toBeVisible();
    // Nothing the model wrote ran, loaded or navigates.
    expect(await win.evaluate(() => (window as unknown as { hacked?: number }).hacked)).toBeUndefined();
    expect(await text.locator("script, img, a, iframe, foreignObject, [onerror], [onclick]").count()).toBe(0);
    await expect(text).toContainText("a link");
    await expect(text).toContainText("window.hacked = 1");
  });
});

test("a diagram that cannot be drawn shows its source, quietly, and the card goes on", async () => {
  await run("flowchart LR\n  A[Light --> ??? ((", async (win) => {
    const text = win.getByTestId("card-text");
    await expect(text.getByTestId("diagram-failed")).toBeVisible({ timeout: 15_000 });
    await expect(text.getByTestId("diagram-failed")).toContainText("This diagram couldn't be drawn.");
    await expect(text.getByTestId("diagram-failed")).toContainText("flowchart LR");
    await expect(text.locator("table")).toBeVisible();
  });
});

test("a diagram with a click handler is drawn without it", async () => {
  await run(`${FLOW}\n  click A callback "tip"\n  click B "https://example.com"`, async (win) => {
    const diagram = win.getByTestId("card-text").getByTestId("diagram");
    await expect(diagram.locator("svg")).toBeVisible({ timeout: 15_000 });
    expect(await diagram.locator("a, [onclick], script").count()).toBe(0);
  });
});

test("every kind of diagram the prompts offer is drawn", async () => {
  const kinds = [
    "sequenceDiagram\n  participant L as Learner\n  participant A as App\n  L->>A: answer\n  A-->>L: feedback",
    "stateDiagram-v2\n  direction LR\n  [*] --> New\n  New --> Learning: read\n  Learning --> Known: recall\n  Known --> [*]",
    "classDiagram\n  class Idea {\n    +title\n    +keyPoints\n  }\n  class Lesson\n  Idea <|-- Lesson",
    "graph TD\n  A --> B",
    "stateDiagram\n  [*] --> A\n  A --> B",
  ];
  await run(kinds[0]!, async (win) => {
    await expect(win.getByTestId("card-text").getByTestId("diagram").locator("svg")).toBeVisible({ timeout: 15_000 });
  });
  for (const kind of kinds.slice(1)) {
    await run(kind, async (win) => {
      await expect(win.getByTestId("card-text").getByTestId("diagram").locator("svg")).toBeVisible({ timeout: 15_000 });
    });
  }
});

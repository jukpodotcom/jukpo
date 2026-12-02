/**
 * The rich lesson card, both themes, into test-results/screens/rich-<nn>-<name>-<graphite|paper>.png: a table, maths,
 * code and a flowchart; a diagram that cannot be drawn; a sequence, a state and a class diagram; a chart, a pie, a
 * timeline, a mind map and a quadrant. Every card carries \\ce equations. Like the other screens it asserts only that
 * each state was reached.
 */
import { expect, test, type Page } from "@playwright/test";
import { FLOW, NEW_KINDS, run } from "../support/rich";

async function snap(win: Page, name: string, theme: string) {
  await win.evaluate(async () => {
    await document.fonts.ready;
  });
  await win.getByTestId("lesson-card").screenshot({ path: `test-results/screens/rich-${name}-${theme}.png` });
}

const SHOWN = (win: Page) =>
  expect(win.getByTestId("card-text").getByTestId("diagram").locator("svg")).toBeVisible({ timeout: 15_000 });

test("a card with a table, maths, code and a flowchart", async () => {
  await run(FLOW, async (win, theme) => {
    await SHOWN(win);
    await snap(win, "01-lesson", theme);
  });
});
test("a diagram that cannot be drawn", async () => {
  await run("flowchart LR\n  A[Light --> ??? ((", async (win, theme) => {
    await expect(win.getByTestId("diagram-failed")).toBeVisible({ timeout: 15_000 });
    await snap(win, "02-broken-diagram", theme);
  });
});
const KINDS = [
  [
    "03-sequence",
    "sequenceDiagram\n  participant L as Learner\n  participant A as App\n  L->>A: answer\n  A-->>L: feedback",
  ],
  [
    "04-state",
    "stateDiagram-v2\n  direction LR\n  [*] --> New\n  New --> Learning: read\n  Learning --> Known: recall",
  ],
  ["05-class", "classDiagram\n  class Idea {\n    +title\n    +keyPoints\n  }\n  class Lesson\n  Idea <|-- Lesson"],
  ["06-xychart", NEW_KINDS.xychart],
  ["07-pie", NEW_KINDS.pie],
  ["08-timeline", NEW_KINDS.timeline],
  ["09-mindmap", NEW_KINDS.mindmap],
  ["10-quadrant", NEW_KINDS.quadrant],
] as const;
for (const [name, source] of KINDS) {
  test(`a ${name} diagram`, async () => {
    await run(source, async (win, theme) => {
      await SHOWN(win);
      await snap(win, name, theme);
    });
  });
}

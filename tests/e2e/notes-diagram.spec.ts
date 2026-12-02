/**
 * Mermaid in a note: a ```mermaid fence is drawn in place when the cursor is away, shows its source when it is in,
 * says so when it cannot be drawn, follows the theme, and nothing in it acts.
 */
import { readFile, readdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { shot, space } from "../support/ui";

const FLOW = "```mermaid\nflowchart LR\n  Start[Wake up] --> Done[Write it down]\n```";

async function openNotebook(win: Page) {
  await space(win, "Stoicism").getByRole("button").first().click();
  const rail = win.getByTestId("notes-rail");
  const panel = win.getByTestId("notes-panel");
  await expect(panel.or(rail)).toBeVisible();
  if (await rail.isVisible()) await rail.getByRole("button").click();
  await expect(panel).toBeVisible();
  const content = win.locator("[data-note='space']").getByTestId("note-text");
  await content.click();
  return { panel, content };
}

/**
 * Types `text` (each newline a real Enter, which the editor's closing-bracket and list keys leave alone in a fence) at
 * the end of the notebook.
 */
async function write(win: Page, text: string) {
  await win.keyboard.press("ControlOrMeta+End");
  await win.keyboard.insertText(text);
}

const launchSpace = () =>
  launch({
    before: async (home) => {
      await seed(home, async (s) => {
        await s.space("Stoicism", { Control: ["Dichotomy"] }, Date.parse("2026-10-01T10:00:00Z"));
      });
    },
  });

test(
  "a mermaid fence is drawn off the " +
    "cursor, shows its source on it, " +
    "and stays a fence on disk; the " +
    "theme redraws it " +
    "without an empty box",
  async () => {
    const launched = await launchSpace();
    try {
      const win = await launched.app.firstWindow();
      await win.emulateMedia({ colorScheme: "dark" });
      const { content, panel } = await openNotebook(win);
      await write(win, `${FLOW}\n\nlast line`);
      const drawn = content.getByTestId("note-diagram");
      await expect(drawn.locator("svg")).toBeVisible({ timeout: 15_000 });
      await expect(drawn).toContainText("Wake up");
      await expect(drawn).toContainText("Write it down");
      await expect(content).not.toContainText("flowchart LR");
      // The diagram fits the panel.
      const box = (await drawn.boundingBox())!;
      const wide = (await panel.boundingBox())!;
      expect(box.width).toBeLessThanOrEqual(wide.width);
      // Up past the blank line: the cursor enters the block and its source opens.
      await win.keyboard.press("ArrowUp");
      await win.keyboard.press("ArrowUp");
      await expect(content).toContainText("flowchart LR");
      await expect(content.getByTestId("note-diagram")).toHaveCount(0);
      // Down again, out of it: drawn once more.
      await win.keyboard.press("ArrowDown");
      await win.keyboard.press("ArrowDown");
      await win.keyboard.press("ArrowDown");
      await expect(content.getByTestId("note-diagram").locator("svg")).toBeVisible({ timeout: 15_000 });
      // A press on the picture opens its source.
      await content.getByTestId("note-diagram").click();
      await expect(content).toContainText("flowchart LR");
      await win.keyboard.press("ControlOrMeta+End");
      await expect(content.getByTestId("note-diagram").locator("svg")).toBeVisible({ timeout: 15_000 });
      // The theme changes under the drawn diagram: drawn again, never an empty box.
      const fill = () =>
        content
          .getByTestId("note-diagram")
          .locator("svg")
          .evaluate((svg) => svg.outerHTML);
      const before = await fill();
      await win.emulateMedia({ colorScheme: "light" });
      await expect.poll(fill, { timeout: 15_000 }).not.toBe(before);
      await expect(content.getByTestId("note-diagram")).toContainText("Wake up");
      await expect(content.getByTestId("note-diagram").locator("svg")).toBeVisible();
      await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await shot(win, "notes-diagram");
      // On disk it is still the fence.
      await expect(panel.getByTestId("note-status")).toHaveText("Saved");
      const notes = (await readdir(launched.home, { recursive: true })).filter((f) => f.endsWith(".md"));
      const texts = await Promise.all(notes.map((f) => readFile(`${launched.home}/${f}`, "utf8")));
      expect(texts.some((t) => t.includes(FLOW))).toBe(true);
    } finally {
      await launched.close();
    }
  },
);

test("a diagram that cannot be drawn shows its source and a quiet word", async () => {
  const launched = await launchSpace();
  try {
    const win = await launched.app.firstWindow();
    const { content } = await openNotebook(win);
    await write(win, "```mermaid\nflowchart LR\n  A --> \n  ((( nonsense\n```\n\nlast line");
    const failed = content.getByTestId("note-diagram-failed");
    await expect(failed).toBeVisible({ timeout: 15_000 });
    await expect(failed).toContainText("This diagram couldn't be drawn.");
    await expect(failed).toContainText("nonsense");
    await expect(content.getByTestId("note-diagram")).toHaveCount(0);
  } finally {
    await launched.close();
  }
});

test("nothing in a note's diagram acts: click handlers, init directives and HTML are inert", async () => {
  const launched = await launchSpace();
  try {
    const win = await launched.app.firstWindow();
    await win.evaluate(() => void ((window as unknown as { pwned: number }).pwned = 0));
    const { content } = await openNotebook(win);
    const hostile = [
      "```mermaid",
      "%%{init: {'securityLevel': 'loose', 'flowchart': {'htmlLabels': true}}}%%",
      "flowchart LR",
      '  A["<img src=x onerror=window.pwned=1>Alpha"] --> B["<script>window.pwned=1</script>Beta"]',
      "  click A call alert(1)",
      '  click B href "javascript:window.pwned=1"',
      "```",
      "",
      "last line",
    ].join("\n");
    await write(win, hostile);
    // Either drawn without any of it, or shown as source: never acting.
    const result = content.getByTestId("note-diagram").or(content.getByTestId("note-diagram-failed"));
    await expect(result).toBeVisible({ timeout: 15_000 });
    // Nothing is still being drawn, and a load of the hostile image's own URL, asked for now, has ended: the onerror of
    // any such image made earlier (even out of the page, as Mermaid measures) would have run before it.
    await expect(content.getByTestId("note-diagram-loading")).toHaveCount(0);
    await win.evaluate(
      () =>
        new Promise<void>((done) => {
          const probe = new Image();
          probe.onerror = probe.onload = () => done();
          probe.src = "x";
        }),
    );
    const diagram = content.getByTestId("note-diagram");
    if (await diagram.count()) {
      expect(await diagram.locator("script, img, a, [onclick], [onerror], foreignObject").count()).toBe(0);
      expect(await diagram.locator("svg").evaluate((s) => s.outerHTML)).not.toMatch(/javascript:|onerror|<script/i);
    }
    // The only img/script in the editor are none: the source, where shown, is text.
    expect(await content.locator("img:not(.cm-widgetBuffer), script").count()).toBe(0);
    expect(await win.evaluate(() => (window as unknown as { pwned: number }).pwned)).toBe(0);
  } finally {
    await launched.close();
  }
});
